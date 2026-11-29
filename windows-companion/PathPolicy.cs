namespace NOVA.WindowsCompanion;

public static class PathPolicy
{
    private static readonly HashSet<string> CreateExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".txt", ".md", ".csv", ".json", ".xml"
    };

    private static readonly HashSet<string> CreateExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".txt", ".md", ".csv", ".json", ".xml"
    };

    private static readonly HashSet<string> TextExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".txt", ".md", ".csv", ".json", ".xml", ".log", ".ini",
        ".cs", ".js", ".mjs", ".ts", ".tsx", ".py", ".html", ".css",
        ".yml", ".yaml", ".toml", ".sql"
    };

    public static bool IsSafeTextExtension(string path) =>
        TextExtensions.Contains(Path.GetExtension(path));

    public static bool IsSafeCreateExtension(string path) =>
        CreateExtensions.Contains(Path.GetExtension(path));

    public static bool IsSafeCreateExtension(string path) =>
        CreateExtensions.Contains(Path.GetExtension(path));

    public static bool TryResolveAllowedPath(
        string requestedPath,
        IEnumerable<string> allowedRoots,
        out string fullPath,
        out string error)
    {
        fullPath = string.Empty;
        error = string.Empty;

        if (string.IsNullOrWhiteSpace(requestedPath) || requestedPath.Length > 1024)
        {
            error = "A valid file or folder path is required.";
            return false;
        }

        string candidate;
        try
        {
            candidate = Path.GetFullPath(requestedPath.Trim());
        }
        catch
        {
            error = "The requested path is invalid.";
            return false;
        }

        foreach (var rootValue in allowedRoots)
        {
            if (string.IsNullOrWhiteSpace(rootValue)) continue;

            string root;
            try { root = Path.GetFullPath(rootValue).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar); }
            catch { continue; }

            var rootWithSeparator = root + Path.DirectorySeparatorChar;
            var inside = candidate.Equals(root, StringComparison.OrdinalIgnoreCase) ||
                         candidate.StartsWith(rootWithSeparator, StringComparison.OrdinalIgnoreCase);
            if (!inside) continue;

            if (ContainsReparsePoint(candidate, root))
            {
                error = "Symbolic links and junctions are not allowed for companion file access.";
                return false;
            }

            fullPath = candidate;
            return true;
        }

        error = "This path is outside the folders approved for NOVA.";
        return false;
    }

    private static bool ContainsReparsePoint(string candidate, string root)
    {
        var current = candidate;
        while (!current.Equals(root, StringComparison.OrdinalIgnoreCase))
        {
            if (File.Exists(current) || Directory.Exists(current))
            {
                try
                {
                    if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                        return true;
                }
                catch { return true; }
            }

            var parent = Path.GetDirectoryName(current);
            if (string.IsNullOrEmpty(parent) || parent.Equals(current, StringComparison.OrdinalIgnoreCase))
                break;
            current = parent;
        }
        return false;
    }
}
