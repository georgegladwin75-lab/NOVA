using System.Net;
using System.Net.Http.Json;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace NOVA.WindowsCompanion;

internal sealed record CompanionConfig(string ServerUrl, string ProtectedToken, string[] AllowedRoots);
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
            Console.WriteLine("Available tasks: system status, approved-folder listing and text reads; user-approved new text files and allowlisted app launches.");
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

        Console.WriteLine("First-time setup");
        Console.Write("NOVA HTTPS server address: ");
        var serverUrl = ValidateServerUrl(Console.ReadLine() ?? string.Empty);
        Console.Write("Windows device token from NOVA Security (input is hidden): ");
        var deviceToken = ReadSecret();
        if (string.IsNullOrWhiteSpace(deviceToken)) throw new InvalidOperationException("A Windows device token is required.");

        using var client = new HttpClient { BaseAddress = new Uri(serverUrl.TrimEnd('/') + "/"), Timeout = TimeSpan.FromSeconds(30) };
        client.DefaultRequestHeaders.TryAddWithoutValidation("X-NOVA-Token", deviceToken);
        using var verification = await client.GetAsync("api/windows/next");
        if (!verification.IsSuccessStatusCode)
            throw new InvalidOperationException("Device token verification failed. Pair Windows Companion in NOVA Security and try again. Server status: " + (int)verification.StatusCode);

        var protectedToken = ProtectedData.Protect(
            Encoding.UTF8.GetBytes(deviceToken), Entropy, DataProtectionScope.CurrentUser);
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
                    Console.WriteLine("NOVA requested task: " + task.Action);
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
                "create_text_file" => await CreateTextFileAsync(ReadPath(task), ReadStringArg(task, "content"), allowedRoots),
                "open_app" => OpenAllowedApp(ReadStringArg(task, "app")),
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

    private static string ReadStringArg(CompanionTask task, string name) =>
        task.Args.ValueKind == JsonValueKind.Object &&
        task.Args.TryGetProperty(name, out var value)
            ? value.GetString() ?? string.Empty
            : string.Empty;

    private static async Task<object> CreateTextFileAsync(string requestedPath, string content, string[] allowedRoots)
    {
        if (!PathPolicy.TryResolveAllowedPath(requestedPath, allowedRoots, out var path, out var error))
            return new { error };
        if (!PathPolicy.IsSafeCreateExtension(path))
            return new { error = "Only .txt, .md, .csv, .json and .xml files can be created." };
        if (content.Length > 20000)
            return new { error = "Text content exceeds the 20,000 character limit." };
        if (File.Exists(path))
            return new { error = "That file already exists. NOVA will not overwrite existing files." };

        var parent = Path.GetDirectoryName(path);
        if (string.IsNullOrEmpty(parent) || !Directory.Exists(parent))
            return new { error = "The destination folder does not exist." };

        await using (var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, useAsync: true))
        await using (var writer = new StreamWriter(stream, new UTF8Encoding(false, true)))
        {
            await writer.WriteAsync(content);
        }
        return new { path, created = true, characters = content.Length };
    }

    private static object OpenAllowedApp(string requestedApp)
    {
        var app = requestedApp.Trim().ToLowerInvariant();
        var target = app switch
        {
            "notepad" => "notepad.exe",
            "calculator" => "calc.exe",
            "explorer" => "explorer.exe",
            "settings" => "ms-settings:",
            _ => string.Empty
        };
        if (string.IsNullOrEmpty(target))
            return new { error = "Only Notepad, Calculator, File Explorer and Windows Settings can be opened." };

        Process.Start(new ProcessStartInfo { FileName = target, UseShellExecute = true });
        return new { opened = true, app };
    }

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

    private static async Task<object> CreateTextFileAsync(CompanionTask task, string[] allowedRoots)
    {
        var requestedPath = ReadPath(task);
        if (!PathPolicy.TryResolveAllowedPath(requestedPath, allowedRoots, out var path, out var error))
            return new { error };
        if (!PathPolicy.IsSafeCreateExtension(path))
            return new { error = "Only .txt, .md, .csv, .json and .xml files can be created." };
        if (task.Args.ValueKind != JsonValueKind.Object ||
            !task.Args.TryGetProperty("content", out var contentValue) ||
            contentValue.ValueKind != JsonValueKind.String)
            return new { error = "Text content is required." };

        var content = contentValue.GetString() ?? string.Empty;
        if (content.Length > 20000 || content.Contains('\0'))
            return new { error = "Text content must be at most 20,000 characters." };

        try
        {
            await using var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            await using var writer = new StreamWriter(stream, new UTF8Encoding(false, true));
            await writer.WriteAsync(content);
            return new { path, created = true, bytes = Encoding.UTF8.GetByteCount(content) };
        }
        catch (IOException) when (File.Exists(path))
        {
            return new { error = "A file already exists at that path. NOVA never overwrites existing files." };
        }
    }

    private static object OpenAllowlistedApp(CompanionTask task)
    {
        var app = task.Args.ValueKind == JsonValueKind.Object &&
                  task.Args.TryGetProperty("app", out var value)
            ? value.GetString()?.Trim().ToLowerInvariant()
            : null;

        var target = app switch
        {
            "notepad" => "notepad.exe",
            "calculator" => "calc.exe",
            "explorer" => "explorer.exe",
            "settings" => "ms-settings:",
            _ => null
        };
        if (target is null) return new { error = "This Windows app is not allowlisted." };

        try
        {
            Process.Start(new ProcessStartInfo
            {
                FileName = target,
                UseShellExecute = true
            });
            return new { opened = app };
        }
        catch (Exception error)
        {
            return new { error = "Windows could not open the selected app: " + error.Message };
        }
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
