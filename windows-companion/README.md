# NOVA Windows Companion

The Windows Companion connects outward to your NOVA server over HTTPS. It does not open an inbound port on the PC.

## First run

1. Download the `NOVA.WindowsCompanion` artifact from the GitHub Actions run.
2. Run `NOVA.WindowsCompanion.exe` on Windows.
3. In NOVA Security settings on your phone, choose **Pair Windows Companion** and copy the one-time Windows device token.
4. Enter your NOVA HTTPS server address and paste the Windows device token into the hidden prompt.
5. The Companion verifies the token and stores it encrypted with Windows DPAPI for the current Windows user.

The master token never leaves NOVA on your phone. If you revoke the Windows device in NOVA Security settings, its token stops working.

## Permissions

By default, the Companion can only read from the current user's Documents, Desktop and Downloads folders. You can edit `%LOCALAPPDATA%\NOVA\windows-companion.json` to add or remove allowed roots. The token remains DPAPI-encrypted.

Supported normal-mode actions:
- Basic Windows system status
- One-level directory listing (up to 100 entries)
- Reading supported text files up to 24 KB
- Creating a new .txt, .md, .csv, .json or .xml file inside an approved folder, only after the user reviews the exact path/content and taps **Approve & do it** in NOVA. Existing files are never overwritten.
- Opening only Notepad, Calculator, File Explorer or Windows Settings, only after the user approves in NOVA.

It does not run shell commands, execute code, delete files, install software, launch arbitrary executables, or send messages. Those capabilities remain locked.

The Companion must stay running while NOVA needs it. It polls the NOVA server every two seconds over HTTPS. It does not require an inbound firewall rule.


Matrix requests can use read-only Windows Companion tools, but approval-required Windows actions are intentionally blocked from Matrix. Open NOVA on the Android device to review the exact action and approve it.
