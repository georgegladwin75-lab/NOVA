using NOVA.WindowsCompanion;

var temp = Path.Combine(Path.GetTempPath(), "nova-companion-tests-" + Guid.NewGuid().ToString("N"));
var allowed = Path.Combine(temp, "allowed");
var outside = Path.Combine(temp, "outside");
Directory.CreateDirectory(allowed);
Directory.CreateDirectory(outside);

try
{
    var insideFile = Path.Combine(allowed, "notes.txt");
    var outsideFile = Path.Combine(outside, "private.txt");
    await File.WriteAllTextAsync(insideFile, "safe");
    await File.WriteAllTextAsync(outsideFile, "private");

    if (!PathPolicy.TryResolveAllowedPath(insideFile, new[] { allowed }, out var resolved, out _))
        throw new Exception("Allowed file was rejected.");
    if (!resolved.Equals(Path.GetFullPath(insideFile), StringComparison.OrdinalIgnoreCase))
        throw new Exception("Allowed file path was not normalized.");
    if (PathPolicy.TryResolveAllowedPath(outsideFile, new[] { allowed }, out _, out _))
        throw new Exception("Outside file was accepted.");
    if (PathPolicy.TryResolveAllowedPath(Path.Combine(allowed, "..", "outside", "private.txt"), new[] { allowed }, out _, out _))
        throw new Exception("Path traversal was accepted.");
    if (!PathPolicy.IsSafeTextExtension("notes.txt") || !PathPolicy.IsSafeTextExtension("source.cs"))
        throw new Exception("Supported text extension was rejected.");
    if (PathPolicy.IsSafeTextExtension("installer.exe") || PathPolicy.IsSafeTextExtension("image.png"))
        throw new Exception("Unsupported file extension was accepted.");
    if (!PathPolicy.IsSafeCreateExtension("notes.txt") || !PathPolicy.IsSafeCreateExtension("data.json"))
        throw new Exception("Allowed create extension was rejected.");
    if (PathPolicy.IsSafeCreateExtension("script.js") || PathPolicy.IsSafeCreateExtension("source.cs"))
        throw new Exception("Code file creation was accepted.");
    var newTextFile = Path.Combine(allowed, "new-note.md");
    if (!PathPolicy.TryResolveAllowedPath(newTextFile, new[] { allowed }, out _, out _))
        throw new Exception("A new file inside an allowed root was rejected.");
    if (!PathPolicy.IsSafeCreateExtension("new-note.md") || !PathPolicy.IsSafeCreateExtension("data.json"))
        throw new Exception("A supported create extension was rejected.");
    if (PathPolicy.IsSafeCreateExtension("source.cs") || PathPolicy.IsSafeCreateExtension("installer.exe"))
        throw new Exception("An unsafe create extension was accepted.");

    Console.WriteLine("All Windows Companion path policy tests passed.");
}
finally
{
    Directory.Delete(temp, recursive: true);
}
