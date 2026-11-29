using System.Net;
using System.Net.Http.Json;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace NOVA.WindowsCompanion;

internal sealed record CompanionConfig(string ServerUrl, string ProtectedToken, string[] AllowedRoots);
internal sealed record PairResponse(string Token);
internal sealed record CompanionTask(string Id, string Action, JsonElement Args);
internal sealed record NextResponse(CompanionTask? Task);

internal static class Program
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true
    };
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("NOVA-Windows-Companion-v1");
    private const int MaxReadBytes = 24 * 1024;

    public static async Task Main()
    {
        if (!OperatingSystem.IsWindows())
        {
            Console.Error.WriteLine("NOVA Windows Companion only runs on Windows.");
            return;
        }

        try
        {
            var config = await LoadOrPairAsync();
            var token = Encoding.UTF8.GetString(ProtectedData.Unprotect(
                Convert.FromBase64String(config.ProtectedToken), Entropy, DataProtectionScope.CurrentUser));

            using var client = new HttpClient
            {
                BaseAddress = new Uri(config.ServerUrl.TrimEnd('/') + "/"),
                Timeout = TimeSpan.FromSeconds(45)
            };
            client.DefaultRequestHeaders.TryAddWithoutValidation("X-NOVA-Token", token);

            Console.WriteLine("NOVA Windows Companion connected.");
            Console.WriteLine("Allowed folders:");
            foreach (var root in config.AllowedRoots) Console.WriteLine("  " + root);
            Console.WriteLine("Read-only mode: system status, folder listing and small text-file reads.");
            Console.WriteLine("Press Ctrl+C to stop.");

            using var cancellation = new CancellationTokenSource();
            Console.CancelKeyPress += (_, e) =>
            {
                e.Cancel = true;
                cancellation.Cancel();
            };

            await PollAsync(client, config.AllowedRoots, cancellation.Token);
        }
        catch (OperationCanceledException)
        {
            Console.WriteLine("NOVA Windows Companion stopped.");
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("NOVA Windows Companion could not start: " + error.Message);
            Environment.ExitCode = 1;
        }
    }

    [SupportedOSPlatform("windows")]
    private static async Task<CompanionConfig> LoadOrPairAsync()
    {
        var folder = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "NOVA");
        Directory.CreateDirectory(folder);
        var configPath = Path.Combine(folder, "windows-companion.json");

        if (File.Exists(configPath))
        {
            var saved = await File.ReadAllTextAsync(configPath);
            var savedConfig = JsonSerializer.Deserialize<CompanionConfig>(saved, JsonOptions);
            if (savedConfig is not null && !string.IsNullOrWhiteSpace(savedConfig.ServerUrl) &&
                !string.IsNullOrWhiteSpace(savedConfig.ProtectedToken) && savedConfig.AllowedRoots?.Length > 0)
                return savedConfig;
            throw new InvalidDataException("The saved NOVA companion configuration is invalid. Remove windows-companion.json and pair again.");
        }

        Console.WriteLine("First-time pairing");
        Console.Write("NOVA HTTPS server address: ");
        var serverUrl = ValidateServerUrl(Console.ReadLine() ?? string.Empty);
        Console.Write("NOVA master token (input is hidden): ");
        var masterToken = ReadSecret();
        if (string.IsNullOrWhiteSpace(masterToken)) throw new InvalidOperationException("A master token is required.");

        using var client = new HttpClient { BaseAddress = new Uri(serverUrl.TrimEnd('/') + "/"), Timeout = TimeSpan.FromSeconds(30) };
        client.DefaultRequestHeaders.TryAddWithoutValidation("X-NOVA-Token", masterToken);
        using var response = await client.PostAsJsonAsync("api/security/devices/pair", new
        {
            name = Environment.MachineName + " Windows Companion",
            platform = "windows"
        });
        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException("Pairing failed. Check the HTTPS address and master token. Server status: " + (int)response.StatusCode);

        var paired = await response.Content.ReadFromJsonAsync<PairResponse>(JsonOptions);
        if (string.IsNullOrWhiteSpace(paired?.Token)) throw new InvalidDataException("The server did not return a device token.");

        var protectedToken = ProtectedData.Protect(
            Encoding.UTF8.GetBytes(paired.Token), Entropy, DataProtectionScope.CurrentUser);
        var roots = DefaultRoots();
        var config = new CompanionConfig(serverUrl, Convert.ToBase64String(protectedToken), roots);
        await File.WriteAllTextAsync(configPath, JsonSerializer.Serialize(config, JsonOptions));
        Console.WriteLine("Pairing successful. The master token was not saved.");
        Console.WriteLine("Device token encrypted for this Windows user with DPAPI.");
        return config;
    }

    private static string ValidateServerUrl(string value)
    {
        if (!Uri.TryCreate(value.Trim(), UriKind.Absolute, out var uri) ||
            uri.UserInfo.Length > 0 || uri.Query.Length > 0 || uri.Fragment.Length > 0 ||
            (uri.Scheme != Uri.UriSchemeHttps && !(uri.IsLoopback && uri.Scheme == Uri.UriSchemeHttp)))
            throw new InvalidOperationException("Use an HTTPS NOVA server address. HTTP is allowed only for localhost.");
        return uri.GetLeftPart(UriPartial.Authority);
    }

    private static string[] DefaultRoots()
    {
        var roots = new[]
        {
            Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
            Environment.GetFolderPath(Environment.SpecialFolder.Desktop),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads")
        };
        return roots.Where(path => !string.IsNullOrWhiteSpace(path))
            .Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
    }

    private static string ReadSecret()
    {
        var value = new StringBuilder();
        while (true)
        {
            var key = Console.ReadKey(intercept: true);
            if (key.Key == ConsoleKey.Enter) break;
            if (key.Key == ConsoleKey.Backspace && value.Length > 0) value.Length--;
            else if (!char.IsControl(key.KeyChar)) value.Append(key.KeyChar);
        }
        Console.WriteLine();
        return value.ToString();
    }

    private static async Task PollAsync(HttpClient client, string[] allowedRoots, CancellationToken cancellationToken)
    {
        while (!cancellationToken.IsCancellationRequested)
        {
            try
            {
                using var response = await client.GetAsync("api/windows/next", cancellationToken);
                if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                {
                    Console.Error.WriteLine("This Windows device was revoked or is no longer paired. Stop the Companion and pair it again if needed.");
                    return;
                }
                response.EnsureSuccessStatusCode();

                var envelope = await response.Content.ReadFromJsonAsync<NextResponse>(JsonOptions, cancellationToken);
                if (envelope?.Task is { } task)
                {
                    Console.WriteLine("NOVA requested read-only task: " + task.Action);
                    var result = await ExecuteTaskAsync(task, allowedRoots);
                    using var posted = await client.PostAsJsonAsync("api/windows/result", new
                    {
                        id = task.Id,
                        result
                    }, JsonOptions, cancellationToken);
                    posted.EnsureSuccessStatusCode();
                }
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception error)
            {
                Console.WriteLine("Connection/task issue: " + error.Message);
            }

            await Task.Delay(TimeSpan.FromSeconds(2), cancellationToken);
        }
    }

    private static async Task<object> ExecuteTaskAsync(CompanionTask task, string[] allowedRoots)
    {
        try
        {
            return task.Action switch
            {
                "system_status" => new
                {
                    computerName = Environment.MachineName,
                    operatingSystem = RuntimeInformation.OSDescription,
                    architecture = RuntimeInformation.OSArchitecture.ToString(),
                    user = Environment.UserName,
                    uptimeSeconds = Environment.TickCount64 / 1000,
                    allowedRoots
                },
                "list_directory" => ListDirectory(ReadPath(task), allowedRoots),
                "read_file" => await ReadTextFileAsync(ReadPath(task), allowedRoots),
                _ => new { error = "This Windows action is not supported." }
            };
        }
        catch (Exception error)
        {
            return new { error = error.Message };
        }
    }

    private static string ReadPath(CompanionTask task) =>
        task.Args.ValueKind == JsonValueKind.Object &&
        task.Args.TryGetProperty("path", out var value)
            ? value.GetString() ?? string.Empty
            : string.Empty;

    private static object ListDirectory(string requestedPath, string[] allowedRoots)
    {
        if (!PathPolicy.TryResolveAllowedPath(requestedPath, allowedRoots, out var path, out var error))
            return new { error };
        if (!Directory.Exists(path)) return new { error = "The requested folder does not exist." };

        var entries = Directory.EnumerateFileSystemEntries(path).Take(100).Select(item =>
        {
            var info = Directory.Exists(item) ? (FileSystemInfo)new DirectoryInfo(item) : new FileInfo(item);
            return new
            {
                name = info.Name,
                isDirectory = info is DirectoryInfo,
                sizeBytes = info is FileInfo file ? file.Length : 0,
                modified = info.LastWriteTimeUtc
            };
        }).ToArray();

        return new { path, entries, truncated = entries.Length == 100 };
    }

    private static async Task<object> ReadTextFileAsync(string requestedPath, string[] allowedRoots)
    {
        if (!PathPolicy.TryResolveAllowedPath(requestedPath, allowedRoots, out var path, out var error))
            return new { error };
        if (!File.Exists(path)) return new { error = "The requested file does not exist." };
        if (!PathPolicy.IsSafeTextExtension(path)) return new { error = "Only supported text files can be read." };

        var info = new FileInfo(path);
        if (info.Length > MaxReadBytes) return new { error = "The file exceeds the 24 KB read limit." };
        var content = await File.ReadAllTextAsync(path, new UTF8Encoding(false, true));
        return new { path, content, sizeBytes = info.Length };
    }
}
