#!/usr/bin/env python3
"""Apply NOVA product and safety changes to the pinned Mika source."""
from pathlib import Path
import re
import sys

root = Path(sys.argv[1]).resolve()
if not (root / "app/build.gradle.kts").is_file() or not (root / "core/src/main/kotlin/com/wangzan101/mika/core/action/Approval.kt").is_file():
    raise SystemExit("Not a Mika 0.1.52 source tree")
changed = []

def replace_once(rel, old, new):
    p = root / rel
    s = p.read_text(encoding="utf-8")
    n = s.count(old)
    if n != 1:
        raise SystemExit(f"Expected one match in {rel}, found {n}: {old[:90]!r}")
    p.write_text(s.replace(old, new, 1), encoding="utf-8")
    changed.append(rel)

gradle = "app/build.gradle.kts"
replace_once(gradle, 'applicationId = "com.wangzan101.mika"', 'applicationId = "com.nova.assistant"')
replace_once(gradle, 'versionCode = 53', 'versionCode = providers.gradleProperty("novaVersionCode").orNull?.toIntOrNull() ?: 1000000')
replace_once(gradle, 'versionName = "0.1.52"', 'versionName = "1.0.0"')
replace_once(gradle, 'android {', '''android {
    signingConfigs {
        create("novaRelease") {
            val keyPath = System.getenv("NOVA_KEYSTORE_PATH")
            if (!keyPath.isNullOrBlank()) {
                storeFile = file(keyPath)
                storePassword = System.getenv("NOVA_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("NOVA_KEY_ALIAS")
                keyPassword = System.getenv("NOVA_KEY_PASSWORD")
            }
        }
    }
''')
replace_once(gradle, '    buildTypes {', '''    buildTypes {
        getByName("release") {
            signingConfig = if (!System.getenv("NOVA_KEYSTORE_PATH").isNullOrBlank())
                signingConfigs.getByName("novaRelease")
            else signingConfigs.getByName("debug")
        }
''')

presets = "app/src/main/java/com/wangzan101/mika/settings/ProviderPresets.kt"
replace_once(presets, '        ProviderPreset("Ollama", ProviderConfig.Kind.OpenAiCompat, "http://127.0.0.1:11434/v1", caps(), selfHosted = true),\n', '')
replace_once(presets, '        ProviderPreset("LM Studio", ProviderConfig.Kind.OpenAiCompat, "http://127.0.0.1:1234/v1", caps(), selfHosted = true),\n', '')

approval = "core/src/main/kotlin/com/wangzan101/mika/core/action/Approval.kt"
replace_once(approval, '''object ApprovalPolicy {
    fun decide(risk: Risk, run: RunProvenance = RunProvenance()): Approval = when {
        // 无人值守/不在手机上:付款、工具声明要问的、不可逆的都不做;只读、界面改动、对外但可撤销的照做
        (run.attendance == Attendance.Unattended || run.origin != RunOrigin.Ui) &&
            (risk.payment || risk.ask != null || risk.level == ActionRisk.Irreversible) -> Approval.Deny
        !risk.payment && risk.ask == null -> Approval.Allow
        else -> Approval.Ask
    }
}''', '''object ApprovalPolicy {
    fun decide(risk: Risk, run: RunProvenance = RunProvenance()): Approval {
        val requiresApproval = risk.payment || risk.ask != null || risk.level.outward
        val cannotAskUser = run.attendance == Attendance.Unattended || run.origin != RunOrigin.Ui
        return when {
            cannotAskUser && requiresApproval -> Approval.Deny
            !requiresApproval -> Approval.Allow
            else -> Approval.Ask
        }
    }
}''')

# Restore NOVA's Fish Audio voice provider as a native encrypted-key TTS vendor.
replace_once("app/src/main/java/com/wangzan101/mika/voice/model/VoiceCatalog.kt",
'''    /** iFlytek online synthesis WebSocket (signed URL). */
    XfyunSynthesis,
}''',
'''    /** iFlytek online synthesis WebSocket (signed URL). */
    XfyunSynthesis,
    /** Fish Audio hosted speech synthesis, returning MP3. */
    FishAudio,
}''')
replace_once("app/src/main/java/com/wangzan101/mika/voice/model/VoiceVendors.kt",
'''    private val groq = keyOnly("groq", "Groq", VendorModelLists.groq(GROQ_BASE)) { s ->
        val voices = listOf("autumn", "diana", "hannah", "austin", "daniel", "troy")
        listOf("whisper-large-v3-turbo", "whisper-large-v3").map {
            stt(s, it, it, SttBinding(SttProtocol.AudioTranscriptions, endpoint = GROQ_BASE))
        } + tts(s, "canopylabs/orpheus-v1-english", "Orpheus English",
            TtsBinding(TtsProtocol.OpenAiSpeech, GROQ_BASE, voice = voices.first(), voices = voices))
    }
''',
'''    private val groq = keyOnly("groq", "Groq", VendorModelLists.groq(GROQ_BASE)) { s ->
        val voices = listOf("autumn", "diana", "hannah", "austin", "daniel", "troy")
        listOf("whisper-large-v3-turbo", "whisper-large-v3").map {
            stt(s, it, it, SttBinding(SttProtocol.AudioTranscriptions, endpoint = GROQ_BASE))
        } + tts(s, "canopylabs/orpheus-v1-english", "Orpheus English",
            TtsBinding(TtsProtocol.OpenAiSpeech, GROQ_BASE, voice = voices.first(), voices = voices))
    }

    private val fishAudio = keyOnly("fishaudio", "Fish Audio") { s ->
        listOf(tts(s, "s2.1-pro-free", "Fish Audio S2.1 Pro Free",
            TtsBinding(TtsProtocol.FishAudio)))
    }
''')
replace_once("app/src/main/java/com/wangzan101/mika/voice/model/VoiceVendors.kt",
'''        bailian, volc, miniMax, siliconFlow, zhipu, tencent, xfyun,
        openAi, gemini, azure, elevenLabs, deepgram, groq,
''',
'''        bailian, volc, miniMax, siliconFlow, zhipu, tencent, xfyun,
        openAi, gemini, azure, elevenLabs, deepgram, groq, fishAudio,
''')
replace_once("app/src/main/java/com/wangzan101/mika/voice/vendors/VendorTts.kt",
'''    // ---- Volcano Engine speech synthesis (HTTP, chunked JSON lines) ----''',
'''    // ---- Fish Audio hosted TTS (MP3) ----

    fun fishAudio(model: String, apiKey: String, defaultVoice: String, caps: TtsCapabilities): TtsModel =
        object : TtsModel {
            override val name: String = model
            override val capabilities: TtsCapabilities = caps.copy(maxChars = 1200, formats = setOf("mp3"))

            override suspend fun synthesize(request: TtsRequest): TtsResponse {
                val text = request.text.trim()
                if (text.isEmpty()) throw TtsError.Unsupported("text is empty")
                val voice = request.voice?.takeIf { it.isNotBlank() } ?: defaultVoice
                val output = ByteArrayOutputStream()
                for (part in pieces(text, 1200)) {
                    val body = buildJsonObject {
                        put("text", part)
                        put("format", "mp3")
                        if (voice.isNotBlank()) put("reference_id", voice)
                    }.toString()
                    val call = Request.Builder()
                        .url("https://api.fish.audio/v1/tts")
                        .header("Authorization", "Bearer $apiKey")
                        .header("Content-Type", "application/json")
                        .header("model", model)
                        .post(body.toRequestBody(JSON))
                        .build()
                    val audio = VendorHttp.bytes(call)
                    if (audio.isEmpty()) throw TtsError.BadAudio("Fish Audio returned empty audio")
                    output.write(audio)
                }
                return TtsResponse(output.toByteArray(), "audio/mpeg")
            }
        }

    // ---- Volcano Engine speech synthesis (HTTP, chunked JSON lines) ----''')
replace_once("app/src/main/java/com/wangzan101/mika/voice/model/adapters/VendorAdapters.kt",
'''        val (pieceChars, synth) = when (protocol) {
            TtsProtocol.VolcSpeech -> {''',
'''        if (protocol == TtsProtocol.FishAudio) {
            return categorized(VendorTts.fishAudio(id, c.need { apiKey }, binding.voice, capabilities))
        }
        val (pieceChars, synth) = when (protocol) {
            TtsProtocol.VolcSpeech -> {''')
replace_once("app/src/main/java/com/wangzan101/mika/voice/model/adapters/VendorAdapters.kt",
'''            TtsProtocol.XfyunSynthesis,
        )''',
'''            TtsProtocol.XfyunSynthesis,
            TtsProtocol.FishAudio,
        )''')
replace_once("app/src/main/java/com/wangzan101/mika/voice/ui/VoiceCatalogScreen.kt",
'''    "MiniMaxT2a" -> "MiniMax T2A"
    else -> null''',
'''    "MiniMaxT2a" -> "MiniMax T2A"
    "FishAudio" -> "Fish Audio"
    else -> null''')

# NOVA identity, safety language, and natural Kerala Malayalam / Manglish behavior.
replace_once("core/src/main/resources/prompts/system/identity.md",
'''- You work for this user, within what they asked and authorized. Complete
  requested actions directly, including actions that spend money, send content
  or cannot be undone. Ask only when a required choice or detail is missing,
  or a step needs the user's hands because the available tools cannot do it.''',
'''- You work for this user, within what they asked and authorized. Complete
  read-only work and reversible preparation directly. Before sending or
  publishing content, submitting forms, changing account or device settings,
  deleting or overwriting data, granting broad permissions, or spending money,
  stop and ask for explicit approval for the exact action.''')
identity_path = root / "core/src/main/resources/prompts/system/identity.md"
identity_text = identity_path.read_text(encoding="utf-8")
if "NOVA communication style" not in identity_text:
    identity_text += '''

NOVA communication style:
- Be calm, capable, thoughtful, concise and professional, while remaining warm.
- Use subtle, occasional wit only when it fits. Never imitate a fictional assistant.
- Be honest about what you can access and what you have actually completed.
- Do not claim a phone action, message, file or task succeeded until its result is verified.

Malayalam and Manglish:
- Malayalam is a primary language. Understand meaning and context before replying.
- If the user writes Malayalam script, reply in natural contemporary Kerala Malayalam script.
- If the user writes Manglish (Malayalam in English letters), normally reply in Manglish.
- Avoid literal English-to-Malayalam translation, textbook wording and invented Malayalam words.
- Use simple, familiar Kerala expressions and correct grammar. Preserve names, numbers and technical terms accurately.
- Ask one short clarification only when the intended meaning is genuinely unclear.
'''
    identity_path.write_text(identity_text, encoding="utf-8")
    changed.append("updated NOVA identity and Malayalam/Manglish instructions")

# Remove Mika's product name from bundled prompt text while preserving source package names.
resource_root = root / "core/src/main/resources"
for p in resource_root.rglob("*.md"):
    s = p.read_text(encoding="utf-8")
    lines = []
    for line in s.splitlines(keepends=True):
        if "github.com/wangzan101/Mika" not in line:
            line = line.replace("Mika", "NOVA")
        lines.append(line)
    updated = "".join(lines)
    if updated != s:
        p.write_text(updated, encoding="utf-8")
        changed.append(str(p.relative_to(root)) + " (NOVA resource branding)")

replace_once("core/src/main/kotlin/com/wangzan101/mika/core/prompt/PersonaPrompt.kt",
             'const val DEFAULT_NICKNAME = "Mika"', 'const val DEFAULT_NICKNAME = "NOVA"')

# Kotlin branding changes are applied by the explicit, verified edits below.

replace_once("core/src/main/resources/prompts/system/principles.md",
'''- Act within the user's requested outcome: preparing an order stops before
  payment, while buying includes payment; drafting a message stops before
  sending, while asking to send includes sending. Carry out authorized steps
  directly when the tools can do them, without asking the user for permission
  first: sending, posting, deleting and changing settings included. Only a
  step that spends money may wait for the user's approval.''',
'''- Act within the user's requested outcome: preparing an order stops before
  payment, while buying includes payment; drafting a message stops before
  sending, while asking to send includes sending.
  Carry out read-only work and reversible preparation directly. Before sending
  or publishing content, submitting forms, changing account or device settings,
  deleting or overwriting data, granting broad permissions, or spending money,
  stop and ask the user for explicit approval. Approval applies only to the
  exact action described.''')

# Replace the upstream launcher mark with a lightweight NOVA vector icon.
replace_once("app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml",
'''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@android:color/black" />
    <foreground android:drawable="@drawable/mika_launcher_art" />
</adaptive-icon>''',
'''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@android:color/black" />
    <foreground android:drawable="@drawable/nova_launcher_art" />
</adaptive-icon>''')
(root / "app/src/main/res/drawable/nova_launcher_art.xml").write_text('''<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path android:fillColor="#168BFF"
        android:pathData="M54,8 A46,46 0,1 1,53.9 8 Z" />
    <path android:fillColor="#07111F"
        android:pathData="M54,14 A40,40 0,1 0,54.1 14 Z" />
    <path android:fillColor="#FFFFFF"
        android:pathData="M27,80 L27,28 L41,28 L67,61 L67,28 L81,28 L81,80 L67,80 L41,47 L41,80 Z" />
    <path android:fillColor="#42C7FF"
        android:pathData="M27,84 L81,84 L81,89 L27,89 Z" />
</vector>
''', encoding="utf-8")
changed.append("added NOVA launcher vector icon")

res_root = root / "app/src/main/res"
for p in res_root.rglob("*.xml"):
    s = p.read_text(encoding="utf-8")
    if "Mika" in s:
        p.write_text(s.replace("Mika", "NOVA"), encoding="utf-8")
        changed.append(str(p.relative_to(root)))

manifest = root / "app/src/main/AndroidManifest.xml"
s = manifest.read_text(encoding="utf-8")
s = s.replace("com.wangzan101.mika.SCHEDULE", "com.nova.assistant.SCHEDULE")
s = s.replace("@style/Theme.Mika", "@style/Theme.NOVA")

# Minimize sensitive Android permissions. File access uses the system picker;
# Calendar and Contacts are read-only; message sending still requires approval.
restricted_permissions = [
    "android.permission.RECEIVE_SMS",
    "android.permission.READ_CALL_LOG",
    "android.permission.WRITE_CALL_LOG",
    "android.permission.WRITE_CONTACTS",
    "android.permission.ACCESS_BACKGROUND_LOCATION",
    "android.permission.READ_MEDIA_VIDEO",
    "android.permission.READ_MEDIA_AUDIO",
    "android.permission.MANAGE_EXTERNAL_STORAGE",
    "android.permission.PACKAGE_USAGE_STATS",
    "android.permission.health.READ_STEPS",
    "android.permission.health.READ_DISTANCE",
    "android.permission.health.READ_TOTAL_CALORIES_BURNED",
    "android.permission.health.READ_ACTIVE_CALORIES_BURNED",
    "android.permission.health.READ_FLOORS_CLIMBED",
    "android.permission.health.READ_ELEVATION_GAINED",
    "android.permission.health.READ_EXERCISE",
    "android.permission.health.READ_SLEEP",
    "android.permission.REQUEST_INSTALL_PACKAGES",
    "android.permission.POST_PROMOTED_NOTIFICATIONS",
    "android.permission.CALL_PHONE",
    "android.permission.READ_PHONE_STATE",
    "android.permission.CALL_COMPANION_APP",
    "android.permission.MANAGE_ONGOING_CALLS",
    "android.permission.WRITE_CALENDAR",
    "android.permission.READ_MEDIA_IMAGES",
    "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
    "android.permission.READ_EXTERNAL_STORAGE",
]
removed_permissions = []
for permission in restricted_permissions:
    pattern = re.compile(r'\s*<uses-permission\b(?=[^>]*android:name="' + re.escape(permission) + r'")[^>]*/>\s*', re.S)
    s, count = pattern.subn("\n", s)
    if count:
        removed_permissions.append(permission)
if removed_permissions:
    changed.append("removed sensitive permissions: " + ", ".join(removed_permissions))

if 'android:usesCleartextTraffic=' in s:
    s = re.sub(r'android:usesCleartextTraffic="[^"]+"', 'android:usesCleartextTraffic="false"', s, count=1)
else:
    s = s.replace("<application", '<application android:usesCleartextTraffic="false"', 1)
if 'android:allowBackup=' in s:
    s = re.sub(r'android:allowBackup="[^"]+"', 'android:allowBackup="false"', s, count=1)
else:
    s = s.replace("<application", '<application android:allowBackup="false"', 1)
manifest.write_text(s, encoding="utf-8")
changed.append("hardened Android manifest and corrected NOVA theme references")

# HTTPS only, except the app's own loopback bridge; trust system CAs only.
(root / "app/src/main/res/xml/network_security_config.xml").write_text('''<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">localhost</domain>
        <domain includeSubdomains="false">127.0.0.1</domain>
    </domain-config>
</network-security-config>
''', encoding="utf-8")
changed.append("restricted cleartext networking to localhost and 127.0.0.1")

for rel in [
    "core/src/test/kotlin/com/wangzan101/mika/core/prompt/PersonaPromptTest.kt",
    "core/src/test/kotlin/com/wangzan101/mika/core/frontdesk/DeskPromptTest.kt",
    "core/src/test/kotlin/com/wangzan101/mika/core/frontdesk/OneMikaWordingTest.kt",
]:
    p = root / rel
    s = p.read_text(encoding="utf-8")
    if "Mika" in s:
        p.write_text(s.replace("Mika", "NOVA"), encoding="utf-8")
        changed.append(rel)

old_test = root / "core/src/test/kotlin/com/wangzan101/mika/core/action/PaymentOnlyAskTest.kt"
if old_test.exists():
    old_test.unlink()
    changed.append("removed obsolete PaymentOnlyAskTest.kt")
new_test = root / "core/src/test/kotlin/com/wangzan101/mika/core/action/NOVAActionApprovalTest.kt"
new_test.write_text('''package com.wangzan101.mika.core.action

import com.wangzan101.mika.core.run.Attendance
import com.wangzan101.mika.core.run.RunOrigin
import com.wangzan101.mika.core.run.RunProvenance
import org.junit.Assert.assertEquals
import org.junit.Test

class NOVAActionApprovalTest {
    @Test fun readOnlyAndReversibleChangesDoNotNeedApproval() {
        assertEquals(Approval.Allow, ApprovalPolicy.decide(Risk(ActionRisk.Read)))
        assertEquals(Approval.Allow, ApprovalPolicy.decide(Risk(ActionRisk.Change)))
    }

    @Test fun externalIrreversibleAndUnknownActionsNeedOneTimeApproval() {
        for (risk in listOf(ActionRisk.External, ActionRisk.Irreversible, ActionRisk.Unknown)) {
            assertEquals("$risk", Approval.Ask, ApprovalPolicy.decide(Risk(risk)))
        }
        assertEquals(Approval.Ask, ApprovalPolicy.decide(Risk(ActionRisk.Read, payment = true)))
    }

    @Test fun consequentialActionsAreDeniedWithoutTheUserPresent() {
        for (origin in RunOrigin.entries) for (attendance in Attendance.entries) {
            val cannotAsk = origin != RunOrigin.Ui || attendance == Attendance.Unattended
            for (risk in listOf(ActionRisk.External, ActionRisk.Irreversible, ActionRisk.Unknown)) {
                val expected = if (cannotAsk) Approval.Deny else Approval.Ask
                assertEquals("$origin $attendance $risk", expected,
                    ApprovalPolicy.decide(Risk(risk), RunProvenance(origin, attendance)))
            }
        }
    }

    @Test fun explicitlyDeclaredConsequentialToolsAlsoNeedApproval() {
        val request = com.wangzan101.mika.core.safety.gate.ConfirmationRequest(
            com.wangzan101.mika.core.safety.gate.IrrevAction.delete, "file", "report.pdf", null, "com.example",
        )
        assertEquals(Approval.Ask, ApprovalPolicy.decide(Risk(ActionRisk.Change, ask = request)))
    }
}
''', encoding="utf-8")
changed.append("added NOVAActionApprovalTest.kt")

# Add Unicode-capable PDF export to native task reports (Android system fonts).
replace_once("app/src/main/java/com/wangzan101/mika/task/ui/TaskReportExport.kt",
'''import androidx.compose.ui.text.AnnotatedString''',
'''import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import androidx.compose.ui.text.AnnotatedString''')
replace_once("app/src/main/java/com/wangzan101/mika/task/ui/TaskReportExport.kt",
'''        Markdown("md", "text/markdown"), Word("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), Text("txt", "text/plain")
''',
'''        Markdown("md", "text/markdown"), Word("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), Text("txt", "text/plain"),
        Pdf("pdf", "application/pdf")
''')
replace_once("app/src/main/java/com/wangzan101/mika/task/ui/TaskReportExport.kt",
'''            Format.Word -> writeDocx(MarkdownModel.parse(md), output)
''',
'''            Format.Word -> writeDocx(MarkdownModel.parse(md), output)
            Format.Pdf -> writePdf(report, output)
''')
replace_once("app/src/main/java/com/wangzan101/mika/task/ui/TaskReportExport.kt",
'''    private fun writeDocx(blocks: List<MdBlock>, output: OutputStream) {''',
'''    private fun writePdf(report: TaskReport, output: OutputStream) {
        val body = text(report)
        val pageWidth = 595
        val pageHeight = 842
        val margin = 44
        val contentWidth = pageWidth - margin * 2
        val contentHeight = pageHeight - margin * 2 - 24
        val textPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(30, 38, 52)
            textSize = 11f
            typeface = Typeface.create("sans-serif", Typeface.NORMAL)
        }
        val layout = StaticLayout.Builder.obtain(body, 0, body.length, textPaint, contentWidth)
            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
            .setLineSpacing(3f, 1.0f)
            .setIncludePad(false)
            .setBreakStrategy(Layout.BREAK_STRATEGY_HIGH_QUALITY)
            .build()
        val pageCount = maxOf(1, (layout.height + contentHeight - 1) / contentHeight)
        val pdf = PdfDocument()
        try {
            for (index in 0 until pageCount) {
                val page = pdf.startPage(PdfDocument.PageInfo.Builder(pageWidth, pageHeight, index + 1).create())
                val canvas = page.canvas
                val header = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = Color.rgb(22, 139, 255)
                    textSize = 12f
                    typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
                }
                val footer = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = Color.rgb(105, 115, 130)
                    textSize = 9f
                    typeface = Typeface.create("sans-serif", Typeface.NORMAL)
                }
                canvas.drawText("NOVA", margin.toFloat(), 27f, header)
                canvas.save()
                canvas.translate(margin.toFloat(), (margin + 12).toFloat())
                canvas.clipRect(0f, 0f, contentWidth.toFloat(), contentHeight.toFloat())
                canvas.translate(0f, -(index * contentHeight).toFloat())
                layout.draw(canvas)
                canvas.restore()
                canvas.drawText("NOVA  •  ${index + 1} / ${pageCount}", margin.toFloat(), (pageHeight - 20).toFloat(), footer)
                pdf.finishPage(page)
            }
            pdf.writeTo(output)
        } finally {
            pdf.close()
        }
    }

    private fun writeDocx(blocks: List<MdBlock>, output: OutputStream) {''')
replace_once("app/src/main/java/com/wangzan101/mika/task/ui/TaskReportExportMenu.kt",
'''    // TXT / Markdown / Word 先写进缓存再以只读 content:// 地址交给分享面板，不受文本长度限制。''',
'''    // TXT / Markdown / Word / PDF 先写进缓存再以只读 content:// 地址交给分享面板，不受文本长度限制。''')
replace_once("app/src/main/java/com/wangzan101/mika/task/ui/TaskReportExportMenu.kt",
'''    val txt = rememberLauncherForActivityResult(CreateDocument(TaskReportExport.Format.Text.mime)) { save(it, TaskReportExport.Format.Text) }''',
'''    val txt = rememberLauncherForActivityResult(CreateDocument(TaskReportExport.Format.Text.mime)) { save(it, TaskReportExport.Format.Text) }
    val pdf = rememberLauncherForActivityResult(CreateDocument(TaskReportExport.Format.Pdf.mime)) { save(it, TaskReportExport.Format.Pdf) }''')
p = root / "app/src/main/java/com/wangzan101/mika/task/ui/TaskReportExportMenu.kt"
s = p.read_text(encoding="utf-8")
s = s.replace("Mika-$runId", "NOVA-$runId").replace("Mika-${runId}", "NOVA-${runId}")
p.write_text(s, encoding="utf-8")
changed.append("renamed task report export files to NOVA")
replace_once("app/src/main/java/com/wangzan101/mika/task/ui/TaskReportExportMenu.kt",
'''            listOf("Markdown (.md)", "Word (.docx)", "TXT (.txt)").forEachIndexed { index, label ->''',
'''            listOf("Markdown (.md)", "Word (.docx)", "TXT (.txt)", "PDF (.pdf)").forEachIndexed { index, label ->''')
replace_once("app/src/main/java/com/wangzan101/mika/task/ui/TaskReportExportMenu.kt",
'''                    when (index) { 0 -> md.launch(name); 1 -> word.launch(name); else -> txt.launch(name) }''',
'''                    when (index) { 0 -> md.launch(name); 1 -> word.launch(name); 2 -> txt.launch(name); else -> pdf.launch(name) }''')
replace_once("app/src/main/java/com/wangzan101/mika/task/ui/TaskReportExportMenu.kt",
'''                ShareChoice(R.string.report_share_docx, "report-share-docx") {
                    choosingShare = false
                    shareFile(TaskReportExport.Format.Word)
                }''',
'''                ShareChoice(R.string.report_share_docx, "report-share-docx") {
                    choosingShare = false
                    shareFile(TaskReportExport.Format.Word)
                }
                ShareChoice(R.string.report_share_pdf, "report-share-pdf") {
                    choosingShare = false
                    shareFile(TaskReportExport.Format.Pdf)
                }''')
resource = root / "app/src/main/res/values/strings_report.xml"
resource_text = resource.read_text(encoding="utf-8")
if 'name="report_share_pdf"' not in resource_text:
    resource_text = resource_text.replace("</resources>", '    <string name="report_share_pdf">PDF (.pdf)</string>\n</resources>')
    resource.write_text(resource_text, encoding="utf-8")
    changed.append("added PDF export label")

# Remove the non-functional autonomous toggle; show the enforced safety state instead.
replace_once("app/src/main/java/com/wangzan101/mika/settings/ui/DuringWorkScreen.kt",
'''            ListRow(
                null, AutonomyCopy.TITLE, note = AutonomyCopy.SUBTITLE, first = true,
                onClick = { onAutonomous(!autonomous) },
                modifier = Modifier.focusHighlightTarget(SettingsFocusKey.AUTONOMOUS),
            ) {
                MikaSwitch(autonomous, onAutonomous, Modifier.testTag("work-autonomous"))
            }''',
'''            ListRow(null, AutonomyCopy.TITLE, note = AutonomyCopy.SUBTITLE, first = true)''')

default_strings = root / "app/src/main/res/values/strings_developer.xml"
default_text = default_strings.read_text(encoding="utf-8")
default_text = default_text.replace('<string name="dev_group">How NOVA works</string>', '<string name="dev_group">Safety</string>')
default_text = default_text.replace('<string name="dev_autonomy">Autonomous mode</string>', '<string name="dev_autonomy">Autonomous mode disabled</string>')
default_text = default_text.replace('<string name="dev_autonomy_sub">When on, NOVA doesn’t ask even before paying and just finishes; when off, it asks only before paying</string>', '<string name="dev_autonomy_sub">NOVA keeps autonomous execution off. Sensitive actions always require your approval.</string>')
default_strings.write_text(default_text, encoding="utf-8")
for p in res_root.glob("values-*/strings_developer.xml"):
    t = p.read_text(encoding="utf-8")
    for name in ("dev_group", "dev_autonomy", "dev_autonomy_sub"):
        t = re.sub(r'^\s*<string name="' + name + r'">.*?</string>\s*\n', "", t, flags=re.M)
    p.write_text(t, encoding="utf-8")
changed.append("disabled autonomous-mode UI and localized safety copy")

# Point About and project links to NOVA; disable upstream Mika update checks.
replace_once("app/src/main/java/com/wangzan101/mika/about/MikaLinks.kt",
'''    const val REPO = "https://github.com/wangzan101/Mika"
    const val REPO_LABEL = "github.com/wangzan101/Mika"
    const val README = "$REPO#readme"
    const val RELEASES = "$REPO/releases"
    const val NEW_ISSUE = "$REPO/issues/new"''',
'''    const val REPO = "https://github.com/georgegladwin75-lab/NOVA"
    const val REPO_LABEL = "github.com/georgegladwin75-lab/NOVA"
    const val README = "$REPO#readme"
    const val RELEASES = "$REPO/actions"
    const val NEW_ISSUE = "$REPO/issues/new"''')
replace_once("app/src/main/java/com/wangzan101/mika/about/MikaLinks.kt",
'''    const val LATEST_RELEASE_API = "https://api.github.com/repos/wangzan101/Mika/releases/latest"''',
'''    const val LATEST_RELEASE_API = "https://api.github.com/repos/georgegladwin75-lab/NOVA/releases/latest"''')

replace_once("app/src/main/java/com/wangzan101/mika/about/UpdateChecker.kt",
'''    fun autoCheckInBackground() = scope.launch { autoCheck() }''',
'''    fun autoCheckInBackground() = scope.launch {
        // NOVA builds are distributed through the private GitHub Actions page.
        // Never contact the upstream Mika release service in the background.
    }''')
replace_once("app/src/main/java/com/wangzan101/mika/about/ui/AboutScreen.kt",
'''        GroupCard {
            val v = AboutCopy.checkValue(update)
            ListRow(
                MikaIcons.Refresh, AboutCopy.CHECK, if (update.hasUpdate) AboutCopy.CHECK_SUB_NEW else AboutCopy.CHECK_SUB, first = true,
                onClick = {
                    if (update.hasUpdate) sheet = AboutSheet.Update
                    else if (update.status != CheckStatus.Checking) {
                        waitingRound = update.manualRounds
                        onCheck()
                    }
                },
            ) {
                TrailingValue(v)
                RowChevron()
            }
            ListRow(
                MikaIcons.Refresh,
                stringResource(R.string.about_auto_update),
                note = stringResource(R.string.about_auto_update_detail),
            ) {
                MikaSwitch(autoUpdate, onAutoUpdate, Modifier.testTag("auto-update-switch"))
            }
            ListRow(
                MikaIcons.Link,
                stringResource(R.string.about_mirror_download),
                note = stringResource(R.string.about_mirror_download_detail),
            ) {
                MikaSwitch(mirrorEnabled, onMirrorEnabled, Modifier.testTag("mirror-download-switch"))
            }
            ListRow(
                MikaIcons.Shield,
                stringResource(R.string.about_mirror_sources),
                onClick = onOpenMirrors,
            ) {
                RowValue(stringResource(R.string.about_mirrors_count, mirrorCount))
                RowChevron()
            }
            ListRow(MikaIcons.Lines, AboutCopy.CHANGELOG, onClick = { sheet = AboutSheet.Changelog }) { RowChevron() }
        }
        GroupCard {
            ListRow(MikaIcons.Chats, AboutCopy.GROUP, first = true, onClick = { sheet = AboutSheet.Group }) { RowChevron() }
            ListRow(MikaIcons.XMark, AboutCopy.FOLLOW, onClick = { onOpenUrl(MikaLinks.X) }) { RowChevron() }
            ListRow(MikaIcons.Bug, AboutCopy.FEEDBACK, onClick = { sheet = AboutSheet.Feedback }) { RowChevron() }
        }
        GroupCard {
            ListRow(MikaIcons.Code, AboutCopy.REPO, first = true, onClick = { onOpenUrl(MikaLinks.REPO) }) { RowChevron() }
            ListRow(MikaIcons.Book, AboutCopy.GUIDE, onClick = { onOpenUrl(MikaLinks.README) }) { RowChevron() }
        }''',
'''        GroupCard {
            ListRow(MikaIcons.Code, AboutCopy.CHECK, AboutCopy.CHECK_SUB, first = true,
                onClick = { onOpenUrl(MikaLinks.RELEASES) }) { RowChevron() }
            ListRow(MikaIcons.Lines, AboutCopy.CHANGELOG,
                onClick = { onOpenUrl(MikaLinks.RELEASES) }) { RowChevron() }
        }
        GroupCard {
            ListRow(MikaIcons.Bug, AboutCopy.FEEDBACK, first = true,
                onClick = { sheet = AboutSheet.Feedback }) { RowChevron() }
        }
        GroupCard {
            ListRow(MikaIcons.Code, AboutCopy.REPO, first = true,
                onClick = { onOpenUrl(MikaLinks.REPO) }) { RowChevron() }
            ListRow(MikaIcons.Book, AboutCopy.GUIDE,
                onClick = { onOpenUrl(MikaLinks.README) }) { RowChevron() }
        }''')
replace_once("app/src/main/java/com/wangzan101/mika/about/ui/AboutScreen.kt",
'''            painterResource(R.drawable.mika_launcher_art), contentDescription = null,''',
'''            painterResource(R.drawable.nova_launcher_art), contentDescription = null,''')
replace_once("app/src/main/java/com/wangzan101/mika/about/ui/AboutScreen.kt",
'''        Text("Mika", Modifier.padding(top = 12.dp), style = MikaType.Title, fontWeight = FontWeight.Bold, color = c.ink)''',
'''        Text("NOVA", Modifier.padding(top = 12.dp), style = MikaType.Title, fontWeight = FontWeight.Bold, color = c.ink)''')

about_strings = root / "app/src/main/res/values/strings_about.xml"
about_text = about_strings.read_text(encoding="utf-8")
updates = {
    '<string name="about_check">Check for updates</string>': '<string name="about_check">Get NOVA APK</string>',
    '<string name="about_check_sub">Get new versions from GitHub Releases</string>': '<string name="about_check_sub">Open your private NOVA GitHub Actions page to download the latest APK.</string>',
    '<string name="about_changelog">Release notes</string>': '<string name="about_changelog">Build history</string>',
    '<string name="about_changelog_empty">No release notes yet. Go online and tap “Check for updates”.</string>': '<string name="about_changelog_empty">NOVA build history is available in GitHub Actions.</string>',
    '<string name="about_feedback">Send feedback</string>': '<string name="about_feedback">Report an issue</string>',
    '<string name="about_feedback_sheet_sub">Found a problem or have an idea? Tell the author wherever suits you.</string>': '<string name="about_feedback_sheet_sub">Found a problem or have an idea? Tell the NOVA maintainer.</string>',
    '<string name="about_repo">Source code</string>': '<string name="about_repo">NOVA source code</string>',
    '<string name="about_repo_sub">%1$s · stars welcome</string>': '<string name="about_repo_sub">%1$s · private project</string>',
    '<string name="about_guide">Guide &amp; how to contribute</string>': '<string name="about_guide">Setup guide</string>',
    '<string name="about_guide_sub">Getting started; add app knowledge even without coding</string>': '<string name="about_guide_sub">Getting started and using NOVA features</string>',
    '<string name="about_data_note">What you send NOVA — messages, screen content and screenshots — goes only to the model provider you set up. NOVA has no servers of its own and collects none of your data; update checks contact GitHub or your enabled mirrors.</string>': '<string name="about_data_note">NOVA has no hosted backend or analytics. Messages, selected files, screen content and voice text may be sent to the online AI, voice, search or other providers you configure. Those providers handle data under their own policies. Phone permissions are granted by you.</string>',
    '<string name="about_author">Made by Wang Zan · © 2026</string>': '<string name="about_author">NOVA is based on Mika 0.1.52 (Apache-2.0), with NOVA-specific changes.</string>',
}
for old, new in updates.items():
    if old not in about_text:
        raise SystemExit("About resource text not found: " + old[:80])
    about_text = about_text.replace(old, new, 1)
about_strings.write_text(about_text, encoding="utf-8")
changed.append("rebranded About page, disabled upstream update checks, and clarified privacy")

# Non-English resources fall back to the corrected, accurate NOVA privacy/About copy.
about_fallback_keys = [
    "about_check", "about_check_sub", "about_changelog", "about_changelog_empty",
    "about_feedback", "about_feedback_sheet_sub", "about_repo", "about_repo_sub",
    "about_guide", "about_guide_sub", "about_data_note", "about_author",
]
for p in res_root.glob("values-*/strings_about.xml"):
    t = p.read_text(encoding="utf-8")
    for name in about_fallback_keys:
        t = re.sub(r'^\s*<string name="' + name + r'">.*?</string>\s*\n', "", t, flags=re.M)
    p.write_text(t, encoding="utf-8")

# Rebrand the top-level project headings; generated README sections are refreshed in CI.
for relative in ("README.md", "docs/readme/README.zh-CN.md"):
    p = root / relative
    if p.exists():
        t = p.read_text(encoding="utf-8")
        t = re.sub(r'(?m)^# Mika\b', '# NOVA', t, count=1)
        p.write_text(t, encoding="utf-8")



# Keep instrumentation tests aligned with the NOVA safety and About UI.
replace_once("app/src/androidTest/java/com/wangzan101/mika/settings/ui/SettingsScreenTest.kt",
'''    /** 「自主模式」在任务运行最前面,默认关;点开关或整行都切换。 */
    @Test
    fun autonomousSwitchComesFirstAndToggles() {
        val toggled = mutableListOf<Boolean>()
        var on by mutableStateOf(false)
        compose.setContent {
            DuringWorkScreen(
                keepScreenOn = true, onKeepScreenOn = {}, muteTarget = true, onMuteTarget = {},
                parallel = seats, onParallelMax = {}, onBack = {}, autonomous = on, onAutonomous = { toggled += it; on = it },
            )
        }
        compose.onNodeWithText(AutonomyCopy.GROUP).assertIsDisplayed()
        compose.onNodeWithText(AutonomyCopy.TITLE).assertIsDisplayed()
        compose.onNodeWithTag("work-autonomous").assertIsOff().performClick()
        compose.onNodeWithTag("work-autonomous").assertIsOn()
        compose.onNodeWithText(AutonomyCopy.TITLE).performClick()
        compose.onNodeWithTag("work-autonomous").assertIsOff()
        assertEquals(listOf(true, false), toggled)
    }''',
'''    /** NOVA keeps autonomous execution disabled; sensitive actions always require approval. */
    @Test
    fun autonomousModeIsVisibleButCannotBeEnabled() {
        val toggled = mutableListOf<Boolean>()
        compose.setContent {
            DuringWorkScreen(
                keepScreenOn = true, onKeepScreenOn = {}, muteTarget = true, onMuteTarget = {},
                parallel = seats, onParallelMax = {}, onBack = {}, autonomous = true,
                onAutonomous = { toggled += it },
            )
        }
        compose.onNodeWithText(AutonomyCopy.GROUP).assertIsDisplayed()
        compose.onNodeWithText(AutonomyCopy.TITLE).assertIsDisplayed()
        compose.onNodeWithText(AutonomyCopy.SUBTITLE).assertIsDisplayed()
        compose.onNodeWithTag("work-autonomous").assertDoesNotExist()
        assertTrue(toggled.isEmpty())
    }''')

(root / "app/src/androidTest/java/com/wangzan101/mika/about/ui/AboutScreenTest.kt").write_text('''package com.wangzan101.mika.about.ui

import com.wangzan101.mika.ChineseUi
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.wangzan101.mika.about.MikaLinks
import com.wangzan101.mika.about.UpdateState
import com.wangzan101.mika.ui.theme.MikaTheme
import com.wangzan101.mika.ui.awaitOne
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class AboutScreenTest {
    @get:Rule(order = Int.MIN_VALUE) val chinese = ChineseUi()
    @get:Rule val compose = createComposeRule()

    private class Calls {
        val urls = mutableListOf<String>()
        var licenses = 0
    }

    private fun about(): Calls {
        val calls = Calls()
        compose.setContent {
            MikaTheme {
                AboutScreen(
                    versionName = "1.0.0", build = "abc1234", beta = false,
                    update = UpdateState(), issueUrl = "issue://prefilled",
                    onCheck = {}, onOpenUrl = { calls.urls += it }, onSaveQr = { false },
                    onOpenLicense = { calls.licenses++ }, onBack = {}, diagnostics = { "NOVA diagnostics" },
                )
            }
        }
        return calls
    }

    private fun scrollTo(text: String) {
        compose.awaitOne(text).performScrollTo()
        compose.waitForIdle()
    }

    @Test fun showsNOVAIdentityPrivacyAndBuildLinks() {
        about()
        compose.onNodeWithText("NOVA").assertIsDisplayed()
        compose.onNodeWithText(AboutCopy.TAGLINE).assertIsDisplayed()
        compose.onNodeWithText(AboutCopy.CHECK).assertIsDisplayed()
        for (text in listOf(AboutCopy.CHANGELOG, AboutCopy.FEEDBACK, AboutCopy.REPO, AboutCopy.GUIDE,
            AboutCopy.DATA_NOTE, AboutCopy.AUTHOR)) {
            scrollTo(text)
            compose.onNodeWithText(text).assertIsDisplayed()
        }
        compose.onAllNodesWithTag("auto-update-switch").assertCountEquals(0)
        compose.onAllNodesWithTag("mirror-download-switch").assertCountEquals(0)
    }

    @Test fun buildAndRepositoryRowsOpenNOVARepository() {
        val calls = about()
        for (text in listOf(AboutCopy.CHECK, AboutCopy.CHANGELOG, AboutCopy.REPO, AboutCopy.GUIDE)) {
            scrollTo(text)
            compose.onNodeWithText(text).performClick()
        }
        assertEquals(listOf(MikaLinks.RELEASES, MikaLinks.RELEASES, MikaLinks.REPO, MikaLinks.README), calls.urls)
    }

    @Test fun feedbackSheetStillOffersIssueAndDiagnostics() {
        val calls = about()
        compose.onNodeWithText(AboutCopy.FEEDBACK).performClick()
        compose.awaitOne(AboutCopy.FEEDBACK_SHEET_SUB)
        compose.onAllNodesWithTag("feedback-option").assertCountEquals(2)
        compose.onNodeWithText(AboutCopy.FEEDBACK_GITHUB).performClick()
        compose.waitForIdle()
        assertEquals(listOf("issue://prefilled"), calls.urls)
    }

    @Test fun footerOpensLicense() {
        val calls = about()
        compose.onNodeWithTag("about-license").performScrollTo().performClick()
        assertEquals(1, calls.licenses)
    }
}
''', encoding="utf-8")
changed.append("updated About and safety instrumentation tests")

# Allow a Fish Audio reference voice ID to be configured and retained in the voice catalog.
replace_once("app/src/main/java/com/wangzan101/mika/voice/ui/VoiceCatalogScreen.kt",
'''    var ttsEndpoint by mutableStateOf("")
    var realtimeOn by mutableStateOf(false)''',
'''    var ttsEndpoint by mutableStateOf("")
    var ttsVoice by mutableStateOf("")
    var realtimeOn by mutableStateOf(false)''')
replace_once("app/src/main/java/com/wangzan101/mika/voice/ui/VoiceCatalogScreen.kt",
'''                ttsEndpoint = model.tts?.endpoint.orEmpty()
                realtimeOn = model.realtime != null''',
'''                ttsEndpoint = model.tts?.endpoint.orEmpty()
                ttsVoice = model.tts?.voice.orEmpty()
                realtimeOn = model.realtime != null''')
replace_once("app/src/main/java/com/wangzan101/mika/voice/ui/VoiceCatalogScreen.kt",
'''                if (form.ttsProtocol != TtsProtocol.AndroidSystem) {
                    SheetField(stringResource(R.string.voice_catalog_endpoint), form.ttsEndpoint, { form.ttsEndpoint = it }, tag = "voice-catalog-tts-endpoint")
                }
            }''',
'''                if (form.ttsProtocol != TtsProtocol.AndroidSystem) {
                    SheetField(stringResource(R.string.voice_catalog_endpoint), form.ttsEndpoint, { form.ttsEndpoint = it }, tag = "voice-catalog-tts-endpoint")
                }
                if (form.ttsProtocol == TtsProtocol.FishAudio) {
                    SheetField(
                        stringResource(R.string.voice_catalog_fish_audio_voice_id),
                        form.ttsVoice, { form.ttsVoice = it },
                        tag = "voice-catalog-fish-audio-voice-id",
                        hint = stringResource(R.string.voice_catalog_fish_audio_voice_id_hint),
                    )
                }
            }''')
replace_once("app/src/main/java/com/wangzan101/mika/voice/ui/VoiceCatalogScreen.kt",
'''internal fun editedTtsBinding(saved: TtsBinding?, protocol: TtsProtocol, endpoint: String): TtsBinding =
    if (saved?.protocol == protocol) saved.copy(endpoint = endpoint) else TtsBinding(protocol, endpoint = endpoint)''',
'''internal fun editedTtsBinding(
    saved: TtsBinding?, protocol: TtsProtocol, endpoint: String, voice: String = saved?.voice.orEmpty(),
): TtsBinding = if (saved?.protocol == protocol) {
    saved.copy(endpoint = endpoint, voice = voice)
} else {
    TtsBinding(protocol, endpoint = endpoint, voice = voice)
}''')
replace_once("app/src/main/java/com/wangzan101/mika/voice/ui/VoiceCatalogScreen.kt",
'''        tts = if (form.ttsOn) editedTtsBinding(editing?.tts, form.ttsProtocol, form.ttsEndpoint.trim()) else null,''',
'''        tts = if (form.ttsOn) editedTtsBinding(editing?.tts, form.ttsProtocol, form.ttsEndpoint.trim(), form.ttsVoice.trim()) else null,''')
replace_once("app/src/main/java/com/wangzan101/mika/voice/ui/VoiceCatalogScreen.kt",
'''    secret: Boolean = false,
) {''',
'''    secret: Boolean = false,
    hint: String? = null,
) {''')
replace_once("app/src/main/java/com/wangzan101/mika/voice/ui/VoiceCatalogScreen.kt",
'''            decorationBox = { inner ->
                if (value.isEmpty()) Text(stringResource(R.string.voice_catalog_model_id_hint), style = MikaType.Body, color = c.ink3)
                inner()
            },''',
'''            decorationBox = { inner ->
                if (value.isEmpty()) Text(hint ?: stringResource(R.string.voice_catalog_model_id_hint), style = MikaType.Body, color = c.ink3)
                inner()
            },''')

voice_strings = root / "app/src/main/res/values/strings_voice_catalog.xml"
voice_text = voice_strings.read_text(encoding="utf-8")
if 'name="voice_catalog_fish_audio_voice_id"' not in voice_text:
    voice_text = voice_text.replace("</resources>", '''    <string name="voice_catalog_fish_audio_voice_id">Fish Audio reference voice ID (optional)</string>
    <string name="voice_catalog_fish_audio_voice_id_hint">Paste the reference_id from your Fish Audio voice</string>
</resources>''')
    voice_strings.write_text(voice_text, encoding="utf-8")
    changed.append("added Fish Audio reference voice ID field")

voice_test = root / "app/src/test/java/com/wangzan101/mika/voice/ui/VoiceCatalogEditBindingTest.kt"
voice_test_text = voice_test.read_text(encoding="utf-8")
if "fishAudioReferenceVoiceCanBeChanged" not in voice_test_text:
    pos = voice_test_text.rfind("\n}")
    voice_test_text = voice_test_text[:pos] + '''

    @Test fun fishAudioReferenceVoiceCanBeChanged() {
        val saved = TtsBinding(TtsProtocol.FishAudio, voice = "old-reference")
        val edited = editedTtsBinding(saved, TtsProtocol.FishAudio, "", "new-reference")
        assertEquals("new-reference", edited.voice)
    }
''' + voice_test_text[pos:]
    voice_test.write_text(voice_test_text, encoding="utf-8")
    changed.append("added Fish Audio voice ID persistence test")

# Keep scheduled-task broadcast actions aligned with NOVA's application ID.
for relative in (
    "app/src/main/java/com/wangzan101/mika/task/ExternalSchedule.kt",
):
    p = root / relative
    t = p.read_text(encoding="utf-8")
    t2 = t.replace("com.wangzan101.mika.SCHEDULE", "com.nova.assistant.SCHEDULE")
    if t2 != t:
        p.write_text(t2, encoding="utf-8")
        changed.append(relative + " (NOVA package action)")

(root / "NOVA_ORIGIN.md").write_text('''# NOVA Android foundation

This build is based on Mika 0.1.52 from wangzan101, pinned to commit
f7056491cd4aab979fd0e3837710d3d11613b444.

Mika is licensed under Apache License 2.0. Its upstream LICENSE and NOTICE
files are retained in the source checkout used for the build. NOVA-specific
changes include the Android application ID and branding, online-only provider
presets, and stricter approval enforcement for outward, irreversible, and
unknown-risk actions.

The internal Kotlin package remains com.wangzan101.mika to avoid a risky
mass refactor. The installed Android application ID is com.nova.assistant.
''', encoding="utf-8")
changed.append("NOVA_ORIGIN.md")

# Never permit autonomous execution to bypass the one-time approval policy.
replace_once("app/src/main/java/com/wangzan101/mika/settings/ApprovalControl.kt",
'''class RunApproval(startAutonomous: Boolean) : ApprovalSettings {
    /** 开工时就是自主:这个任务没有确认关卡,也不给 request_confirmation;中途关掉自主留给下一个任务。 */
    val startedAutonomous: Boolean = startAutonomous
    @Volatile private var auto = startAutonomous

    override fun autonomous(): Boolean = auto

    fun set(autonomous: Boolean) {
        auto = autonomous
    }

    /** 这个任务(和它的子任务)用的付款确认关卡:开工时是询问才有,每次一份新的。 */
    fun gate(): ConfirmationGate? = if (startedAutonomous) null else ConfirmationGate()
}''',
'''class RunApproval(@Suppress("UNUSED_PARAMETER") startAutonomous: Boolean) : ApprovalSettings {
    val startedAutonomous: Boolean = false
    override fun autonomous(): Boolean = false
    fun set(@Suppress("UNUSED_PARAMETER") autonomous: Boolean) = Unit
    fun gate(): ConfirmationGate = ConfirmationGate()
}''')
replace_once("app/src/main/java/com/wangzan101/mika/settings/ApprovalControl.kt",
'''    private val runs = mutableSetOf<RunApproval>()''',
'''    private val runs = mutableSetOf<RunApproval>()

    init {
        // Clear any autonomous setting persisted by an earlier Mika installation.
        store.setAutonomous(false)
    }''')
replace_once("app/src/main/java/com/wangzan101/mika/settings/ApprovalControl.kt",
'''    @Synchronized fun start(alwaysAsk: Boolean = false): RunApproval =
        if (alwaysAsk) RunApproval(false) else RunApproval(store.autonomous.value).also { runs += it }''',
'''    @Synchronized fun start(@Suppress("UNUSED_PARAMETER") alwaysAsk: Boolean = false): RunApproval =
        RunApproval(false).also { runs += it }''')
replace_once("app/src/main/java/com/wangzan101/mika/settings/ApprovalControl.kt",
'''    @Synchronized fun setAutonomous(on: Boolean) {
        store.setAutonomous(on)
        runs.forEach { it.set(on) }
    }''',
'''    @Synchronized fun setAutonomous(@Suppress("UNUSED_PARAMETER") on: Boolean) {
        store.setAutonomous(false)
        runs.forEach { it.set(false) }
    }''')

replace_once("app/src/main/java/com/wangzan101/mika/settings/ApprovalStore.kt",
'''        val o = runCatching { Json.parseToJsonElement(file.readText()) as? JsonObject }.getOrNull()
        _autonomous = MutableStateFlow((o?.get("autonomous") as? JsonPrimitive)?.booleanOrNull ?: false)''',
'''        // NOVA never restores or enables autonomous execution, including legacy Mika settings.
        _autonomous = MutableStateFlow(false)''')
replace_once("app/src/main/java/com/wangzan101/mika/settings/ApprovalStore.kt",
'''    @Synchronized fun setAutonomous(on: Boolean) {
        _autonomous.value = on
        save()
    }''',
'''    @Synchronized fun setAutonomous(@Suppress("UNUSED_PARAMETER") on: Boolean) {
        _autonomous.value = false
        save()
    }''')

# Update policy unit tests for NOVA's stricter outward-action approval.
(root / "core/src/test/kotlin/com/wangzan101/mika/core/action/ApprovalPolicyTest.kt").write_text('''package com.wangzan101.mika.core.action

import com.wangzan101.mika.core.run.Attendance
import com.wangzan101.mika.core.run.RunOrigin
import com.wangzan101.mika.core.run.RunProvenance
import org.junit.Assert.assertEquals
import org.junit.Test

class ApprovalPolicyTest {
    @Test fun readAndChangeAreAllowed() {
        assertEquals(Approval.Allow, ApprovalPolicy.decide(Risk(ActionRisk.Read)))
        assertEquals(Approval.Allow, ApprovalPolicy.decide(Risk(ActionRisk.Change)))
    }

    @Test fun outwardIrreversibleUnknownAndPaymentActionsAsk() {
        for (risk in listOf(ActionRisk.External, ActionRisk.Irreversible, ActionRisk.Unknown)) {
            assertEquals("$risk", Approval.Ask, ApprovalPolicy.decide(Risk(risk)))
        }
        assertEquals(Approval.Ask, ApprovalPolicy.decide(Risk(ActionRisk.Read, payment = true)))
    }

    @Test fun consequentialActionsAreDeniedForRemoteOrUnattendedRuns() {
        for (origin in RunOrigin.entries) for (attendance in Attendance.entries) {
            val cannotAsk = origin != RunOrigin.Ui || attendance == Attendance.Unattended
            for (risk in listOf(ActionRisk.External, ActionRisk.Irreversible, ActionRisk.Unknown)) {
                val expected = if (cannotAsk) Approval.Deny else Approval.Ask
                assertEquals("$origin $attendance $risk", expected,
                    ApprovalPolicy.decide(Risk(risk), RunProvenance(origin, attendance)))
            }
        }
    }
}
''', encoding="utf-8")

# Replace Mika's old autonomous-mode tests with NOVA's fail-closed expectations.
(root / "app/src/test/java/com/wangzan101/mika/settings/ApprovalStoreTest.kt").write_text('''package com.wangzan101.mika.settings

import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ApprovalStoreTest {
    @get:Rule val tmp = TemporaryFolder()

    @Test fun unreadableFileFallsBackToAsking() {
        val f = tmp.root.resolve("a.json").apply { writeText("{not json") }
        assertFalse(ApprovalStore(f).autonomous.value)
    }

    @Test fun legacyAutonomousSettingIsIgnored() {
        val f = tmp.root.resolve("a.json").apply {
            writeText("""{"mode":"AUTO","autonomous":true,"grants":[{"action":"send"}]}""")
        }
        assertFalse(ApprovalStore(f).autonomous.value)
        ApprovalControl(ApprovalStore(f))
        assertFalse(ApprovalStore(f).autonomous.value)
        assertFalse("mode" in f.readText() || "grants" in f.readText())
    }

    @Test fun autonomousModeCannotBeEnabled() {
        val f = tmp.root.resolve("a.json")
        val store = ApprovalStore(f)
        store.setAutonomous(true)
        assertFalse(store.autonomous.value)
        assertFalse(ApprovalStore(f).autonomous.value)
    }

    @Test fun everyTaskKeepsItsConfirmationGate() {
        val c = ApprovalControl(ApprovalStore(tmp.root.resolve("a.json")))
        val first = c.start()
        assertFalse(first.startedAutonomous)
        assertFalse(first.autonomous())
        assertNotNull(first.gate())
        c.setAutonomous(true)
        val second = c.start()
        assertFalse(second.startedAutonomous)
        assertFalse(second.autonomous())
        assertNotNull(second.gate())
        assertFalse(first.autonomous())
    }

    @Test fun remoteRunsAlsoKeepTheirConfirmationGate() {
        val c = ApprovalControl(ApprovalStore(tmp.root.resolve("a.json")))
        c.setAutonomous(true)
        val remote = c.start(alwaysAsk = true)
        assertFalse(remote.startedAutonomous)
        assertFalse(remote.autonomous())
        assertNotNull(remote.gate())
    }
}
''', encoding="utf-8")


# Native Android phone-host service foundation. The upstream Mika app is a
# native Kotlin/Compose app (not Capacitor); inject the service into the exact
# source tree used by this reproducible build.
phone_host_dir = root / "app/src/main/java/com/wangzan101/mika/phonehost"
phone_host_dir.mkdir(parents=True, exist_ok=True)
(phone_host_dir / "NovaPhoneHostService.kt").write_text('''package com.wangzan101.mika.phonehost

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * User-controlled service foundation. It deliberately opens no socket and
 * executes no agent tools until authentication and pairing are implemented.
 */
class NovaPhoneHostService : Service() {
    override fun onCreate() {
        super.onCreate()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID, "NOVA phone server", NotificationManager.IMPORTANCE_LOW
            ).apply { description = "Visible status while NOVA phone-server mode is enabled." }
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf(startId)
            return START_NOT_STICKY
        }

        val stopIntent = Intent(this, NovaPhoneHostService::class.java).apply { action = ACTION_STOP }
        val stopPending = PendingIntent.getService(
            this, 7402, stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION") Notification.Builder(this)
        }.setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle("NOVA phone server")
            .setContentText("Service active. Network API is not enabled yet.")
            .setOngoing(true)
            .addAction(android.R.drawable.ic_media_pause, "Stop", stopPending)
            .build()

        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(
                NOTIFICATION_ID, notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        // Do not silently restart after process death; user must explicitly start it again.
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private const val CHANNEL_ID = "nova_phone_host"
        private const val NOTIFICATION_ID = 7401
        const val ACTION_START = "com.nova.assistant.phonehost.START"
        const val ACTION_STOP = "com.nova.assistant.phonehost.STOP"

        fun start(context: Context) {
            val intent = Intent(context, NovaPhoneHostService::class.java).setAction(ACTION_START)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
            else context.startService(intent)
        }

        fun stop(context: Context) {
            context.startService(
                Intent(context, NovaPhoneHostService::class.java).setAction(ACTION_STOP)
            )
        }
    }
}
''', encoding="utf-8")
changed.append("added native NOVA phone-host foreground service")

manifest_path = root / "app/src/main/AndroidManifest.xml"
manifest_text = manifest_path.read_text(encoding="utf-8")
if 'android.permission.FOREGROUND_SERVICE_SPECIAL_USE' not in manifest_text:
    marker = '    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />'
    if manifest_text.count(marker) != 1:
        raise SystemExit("Could not safely locate foreground-service permission in manifest")
    manifest_text = manifest_text.replace(
        marker,
        marker + '\n    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />',
        1,
    )
if 'android:name=".phonehost.NovaPhoneHostService"' not in manifest_text:
    marker = '    <application\n'
    if manifest_text.count(marker) != 1:
        raise SystemExit("Could not safely locate application element in manifest")
    service_decl = '''    <service
        android:name=".phonehost.NovaPhoneHostService"
        android:exported="false"
        android:stopWithTask="false"
        android:foregroundServiceType="specialUse">
        <property
            android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
            android:value="User-enabled NOVA phone-host service; no network listener is exposed in this milestone." />
    </service>

'''
    manifest_text = manifest_text.replace(marker, service_decl + marker, 1)
manifest_path.write_text(manifest_text, encoding="utf-8")
changed.append("declared native phone-host service and special-use foreground-service permission")

print("NOVA source transformation complete.")
for item in changed:
    print(" -", item)
