package io.lunaos.luma

import android.Manifest
import android.app.Activity
import android.app.PictureInPictureParams
import android.app.SearchManager
import android.app.UiModeManager
import android.app.role.RoleManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.Rational
import android.view.View
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.lifecycleScope
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import io.lunaos.luma.browser.BrowserHost
import io.lunaos.luma.browser.LinkMenu
import io.lunaos.luma.browser.PasswordOffer
import io.lunaos.luma.browser.SitePrompt
import io.lunaos.luma.browser.TabManager
import io.lunaos.luma.core.ChromeImport
import io.lunaos.luma.core.FileChoice
import io.lunaos.luma.data.ThemeChoice
import io.lunaos.luma.data.originOf
import io.lunaos.luma.sync.Sync
import io.lunaos.luma.ui.BookmarksPage
import io.lunaos.luma.ui.BrowserScreen
import io.lunaos.luma.ui.ChromeState
import io.lunaos.luma.ui.HistoryPage
import io.lunaos.luma.ui.LumaTheme
import io.lunaos.luma.ui.Overlay
import io.lunaos.luma.ui.PasswordsPage
import io.lunaos.luma.ui.TwoFactorPage
import io.lunaos.luma.core.Otp
import io.lunaos.luma.core.OtpAccount
import io.lunaos.luma.core.OtpBackup
import io.lunaos.luma.core.TrackingParams
import io.lunaos.luma.data.OtpVault
import io.lunaos.luma.ui.ReaderScreen
import io.lunaos.luma.ui.ReadingListPage
import io.lunaos.luma.ui.SettingsPage
import io.lunaos.luma.ui.TabSwitcher
import kotlinx.coroutines.launch

class MainActivity : FragmentActivity(), BrowserHost {
    private lateinit var manager: TabManager
    private val chrome = ChromeState()

    private var customView by mutableStateOf<View?>(null)
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var sitePrompt by mutableStateOf<SitePrompt?>(null)
    private var linkMenu by mutableStateOf<LinkMenu?>(null)
    private var passwordOffer by mutableStateOf<PasswordOffer?>(null)
    /** Saved passwords were shown after unlocking, until this time. */
    private var unlockedUntil = 0L

    override fun offerPassword(offer: PasswordOffer) {
        passwordOffer?.answer?.invoke(false)
        passwordOffer = offer
    }

    /**
     * Runs `then` after the fingerprint, face or screen lock (for two
     * minutes after that, without asking again). Without a screen lock
     * saved passwords stay hidden.
     */
    fun unlock(then: () -> Unit) {
        if (System.currentTimeMillis() < unlockedUntil) return then()
        val allowed = BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL
        if (BiometricManager.from(this).canAuthenticate(allowed) != BiometricManager.BIOMETRIC_SUCCESS) {
            Toast.makeText(this, "Set a screen lock on this phone to see saved passwords.", Toast.LENGTH_LONG).show()
            return
        }
        val prompt = BiometricPrompt(this, ContextCompat.getMainExecutor(this), object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                unlockedUntil = System.currentTimeMillis() + 2 * 60_000
                then()
            }
        })
        prompt.authenticate(
            BiometricPrompt.PromptInfo.Builder()
                .setTitle("Saved passwords")
                .setSubtitle("Unlock to see them")
                .setAllowedAuthenticators(allowed)
                .build(),
        )
    }

    /**
     * Fingerprint, face or screen lock — every time: it is what unlocks the
     * two-factor codes' key (OtpVault), not just a gate in front of it.
     */
    private fun authenticate(title: String, then: () -> Unit) {
        val allowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL
        } else {
            BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL
        }
        if (BiometricManager.from(this).canAuthenticate(allowed) != BiometricManager.BIOMETRIC_SUCCESS) {
            Toast.makeText(this, "Set a screen lock on this phone first: it is what keeps the codes locked.", Toast.LENGTH_LONG).show()
            return
        }
        BiometricPrompt(this, ContextCompat.getMainExecutor(this), object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) = then()
        }).authenticate(
            BiometricPrompt.PromptInfo.Builder().setTitle(title).setAllowedAuthenticators(allowed).build(),
        )
    }

    /**
     * A page's code field asks for its code: unlocked with fingerprint, face
     * or screen lock (the codes' key needs it), the person picks when there
     * are several, and the codes lock again right after.
     */
    override fun otpFor(host: String, done: (String?) -> Unit) {
        val pick: () -> Unit = {
            val list = OtpVault.accounts.orEmpty().filter { Otp.matches(it, host) }
            fun code(a: OtpAccount): String? {
                if (a.type == "totp") {
                    val now = System.currentTimeMillis()
                    // About to run out: the next one, so the site still takes it.
                    val left = a.period - (now / 1000 % a.period)
                    return Otp.totp(a, if (left < 3) now + 3000 else now)
                }
                val c = Otp.hotp(Otp.base32Decode(a.secret) ?: return null, a.counter, a.algorithm, a.digits)
                saveOtp(OtpVault.accounts.orEmpty().map { if (it.id == a.id) it.copy(counter = it.counter + 1) else it })
                return c
            }
            when (list.size) {
                0 -> { OtpVault.lock(); done(null) }
                1 -> { val c = code(list[0]); OtpVault.lock(); done(c) }
                else -> android.app.AlertDialog.Builder(this)
                    .setTitle("Which two-factor code for $host?")
                    .setItems(list.map { listOf(it.issuer, it.account).filter(String::isNotEmpty).joinToString(" · ").ifEmpty { host } }.toTypedArray()) { _, i ->
                        val c = code(list[i]); OtpVault.lock(); done(c)
                    }
                    .setNegativeButton("Cancel") { _, _ -> OtpVault.lock(); done(null) }
                    .show()
                    .let { }
            }
        }
        if (OtpVault.accounts != null) return pick()
        authenticate("Two-factor code for $host") {
            if (OtpVault.open() == OtpVault.Result.Ok) pick() else done(null)
        }
    }

    /**
     * A site's two-factor setup: "Add to Luma?", then the fingerprint, face or
     * screen lock; the account is kept with the site it was set up on, and its
     * first code goes back to the page's confirmation field.
     */
    override fun offerOtpSetup(text: String, host: String, done: (String?) -> Unit) {
        val found = Otp.import(text).accounts
        if (found.isEmpty()) return done(null)
        val site = Otp.pageKeys(host)?.first ?: host
        val first = found.first()
        val label = listOf(first.issuer, first.account).filter(String::isNotEmpty).joinToString(" · ").ifEmpty { host }
        android.app.AlertDialog.Builder(this)
            .setTitle("Add this two-factor account to Luma?")
            .setMessage("$label\n\nLuma keeps its codes encrypted, and fills them in on $site when the site asks.")
            .setNegativeButton("Not now") { _, _ -> done(null) }
            .setOnCancelListener { done(null) }
            .setPositiveButton("Add") { _, _ ->
                authenticate("Add a two-factor account") {
                    if (OtpVault.open() != OtpVault.Result.Ok) return@authenticate done(null)
                    val current = OtpVault.accounts.orEmpty()
                    val fresh = found.filter { a -> current.none { it.secret == a.secret && it.type == a.type } }.map { it.copy(site = site) }
                    if (fresh.isNotEmpty()) saveOtp(current + fresh)
                    val account = fresh.firstOrNull() ?: current.firstOrNull { it.secret == first.secret } ?: first
                    val code = if (account.type == "totp") Otp.totp(account, System.currentTimeMillis()) else null
                    OtpVault.lock()
                    Toast.makeText(this, if (fresh.isNotEmpty()) "Added to your two-factor codes." else "Already in your two-factor codes.", Toast.LENGTH_SHORT).show()
                    done(code)
                }
            }
            .show()
    }

    private fun openTwoFactor() = authenticate("Two-factor codes") {
        when (val r = OtpVault.open()) {
            OtpVault.Result.Ok -> chrome.overlay = Overlay.TWO_FACTOR
            OtpVault.Result.NeedsUnlock -> Toast.makeText(this, "Unlock didn't reach the key. Try again.", Toast.LENGTH_LONG).show()
            is OtpVault.Result.Failed -> Toast.makeText(this, r.message, Toast.LENGTH_LONG).show()
        }
    }

    private fun saveOtp(list: List<OtpAccount>) {
        when (val r = OtpVault.save(list)) {
            OtpVault.Result.Ok -> Unit
            // The few unlocked minutes are over: once more, then save.
            OtpVault.Result.NeedsUnlock -> authenticate("Save two-factor codes") {
                (OtpVault.save(list) as? OtpVault.Result.Failed)?.let { Toast.makeText(this, it.message, Toast.LENGTH_LONG).show() }
            }
            is OtpVault.Result.Failed -> Toast.makeText(this, r.message, Toast.LENGTH_LONG).show()
        }
    }

    private fun addOtp(text: String) {
        // A backup of Luma's, from the computer or this phone: its passphrase first.
        if (OtpBackup.looksLikeOne(text)) return restoreOtpBackup(text)
        addOtp(Otp.import(text))
    }

    /** scrypt's 128 MB lie outside the app's own (smaller) heap, and go right after. */
    private suspend fun <T> withOtpKeyMemory(work: ((Int) -> java.nio.ByteBuffer) -> T): Result<T> =
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
            var shared: android.os.SharedMemory? = null
            var mapped: java.nio.ByteBuffer? = null
            try {
                Result.success(work { bytes ->
                    android.os.SharedMemory.create(null, bytes).also { shared = it }.mapReadWrite().also { mapped = it }
                })
            } catch (e: OtpBackup.Failed) {
                Result.failure(e)
            } catch (e: android.system.ErrnoException) {
                Result.failure(OtpBackup.Failed("This phone hasn't enough free memory for this. Close some apps and try again."))
            } finally {
                mapped?.let(android.os.SharedMemory::unmap)
                shared?.close()
            }
        }

    /** Asks for a backup's passphrase (twice for a new one). */
    private fun askPassphrase(title: String, message: String, twice: Boolean, then: (String) -> Unit) {
        val field = { hint: String ->
            android.widget.EditText(this).apply {
                this.hint = hint
                inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
                importantForAutofill = android.view.View.IMPORTANT_FOR_AUTOFILL_NO
            }
        }
        val first = field("Passphrase")
        val second = if (twice) field("Repeat the passphrase") else null
        val pad = (20 * resources.displayMetrics.density).toInt()
        val box = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            setPadding(pad, 0, pad, 0)
            addView(first)
            second?.let(::addView)
        }
        val dialog = android.app.AlertDialog.Builder(this).setTitle(title).setMessage(message).setView(box)
            .setNegativeButton("Cancel", null).setPositiveButton("Continue", null).create()
        // No screenshots of it, and it stays open while something is wrong.
        dialog.window?.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        dialog.setOnShowListener {
            dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val text = first.text.toString()
                when {
                    twice && text.length < OtpBackup.MIN_PASSPHRASE -> first.error = "At least ${OtpBackup.MIN_PASSPHRASE} characters"
                    second != null && second.text.toString() != text -> second.error = "The two passphrases differ"
                    text.isNotEmpty() -> { dialog.dismiss(); then(text) }
                }
            }
        }
        dialog.show()
    }

    private fun restoreOtpBackup(text: String) =
        askPassphrase("Restore from a backup", "The passphrase it was saved with.", twice = false) { passphrase ->
            Toast.makeText(this, "Opening the backup…", Toast.LENGTH_SHORT).show()
            lifecycleScope.launch {
                withOtpKeyMemory { memory -> OtpBackup.read(text, passphrase, memory) }.fold(
                    onSuccess = { o ->
                        addOtp(Otp.Imported(o.accounts, "No two-factor accounts found in this file."))
                        if (o.passkeys > 0) Toast.makeText(this@MainActivity, "Its passkeys stay on the computer: Android keeps its own.", Toast.LENGTH_LONG).show()
                    },
                    onFailure = { Toast.makeText(this@MainActivity, it.message, Toast.LENGTH_LONG).show() },
                )
            }
        }

    /** The sealed backup, until the person has picked where it goes. */
    private var otpBackup: String? = null

    private val otpBackupFile = registerForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        pickingOtp = false
        val text = otpBackup
        otpBackup = null
        if (uri == null || text == null) return@registerForActivityResult
        val saved = runCatching { contentResolver.openOutputStream(uri, "wt")!!.use { it.write(text.toByteArray()) } }.isSuccess
        Toast.makeText(this, if (saved) "Backup saved. It opens only with its passphrase, here and on your computer." else "The backup couldn't be saved.", Toast.LENGTH_LONG).show()
    }

    private fun saveOtpBackup() {
        val accounts = OtpVault.accounts ?: return
        if (accounts.isEmpty()) return Toast.makeText(this, "No two-factor accounts yet.", Toast.LENGTH_SHORT).show()
        askPassphrase("Save an encrypted backup", "Choose a passphrase for it. Nobody can recover it.", twice = true) { passphrase ->
            Toast.makeText(this, "Sealing the backup…", Toast.LENGTH_SHORT).show()
            lifecycleScope.launch {
                withOtpKeyMemory { memory -> OtpBackup.write(accounts, passphrase, memory) }.fold(
                    onSuccess = {
                        otpBackup = it
                        pickingOtp = true
                        otpBackupFile.launch("Luma two-factor backup ${java.time.LocalDate.now()}.luma2fa")
                    },
                    onFailure = { Toast.makeText(this@MainActivity, it.message, Toast.LENGTH_LONG).show() },
                )
            }
        }
    }

    private fun addOtp(imported: Otp.Imported) {
        val current = OtpVault.accounts ?: return
        val fresh = imported.accounts.filter { a -> current.none { it.secret == a.secret && it.type == a.type } }
        if (fresh.isNotEmpty()) saveOtp(current + fresh)
        val message = when {
            imported.accounts.isEmpty() -> imported.error ?: "Nothing found."
            fresh.size == imported.accounts.size -> "Added ${fresh.size} accounts."
            else -> "Added ${fresh.size} accounts; ${imported.accounts.size - fresh.size} were here already."
        }
        Toast.makeText(this, message, Toast.LENGTH_LONG).show()
    }

    /** True while the camera or the file picker is open for the codes: leaving then doesn't lock. */
    private var pickingOtp = false

    private val otpScan = registerForActivityResult(ScanContract()) { result ->
        pickingOtp = false
        result.contents?.let(::addOtp)
    }

    fun scanOtpCode() {
        pickingOtp = true
        otpScan.launch(
            ScanOptions()
                .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                .setPrompt("Scan a site's setup code, or Google Authenticator's export")
                .setBeepEnabled(false)
                .setOrientationLocked(false),
        )
    }

    private val otpFile = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        pickingOtp = false
        if (uri == null) return@registerForActivityResult
        val type = contentResolver.getType(uri) ?: ""
        val text = runCatching {
            if (type.startsWith("image/")) qrTextOf(uri)
            else contentResolver.openInputStream(uri)?.use { it.readBytes().take(16 * 1024 * 1024).toByteArray().toString(Charsets.UTF_8) }
        }.getOrNull()
        if (text == null) Toast.makeText(this, if (type.startsWith("image/")) "No QR code found in this picture." else "This file can't be read.", Toast.LENGTH_LONG).show()
        else addOtp(text)
    }

    fun importOtpFile() {
        pickingOtp = true
        otpFile.launch(arrayOf("application/json", "text/plain", "image/*", "application/octet-stream"))
    }

    /** The text of the QR code in a picture, or null. */
    private fun qrTextOf(uri: Uri): String? {
        val bitmap = contentResolver.openInputStream(uri)?.use { android.graphics.BitmapFactory.decodeStream(it) } ?: return null
        // Large photos: scaled down, a QR code stays readable.
        val scale = maxOf(1, maxOf(bitmap.width, bitmap.height) / 1600)
        val b = if (scale > 1) android.graphics.Bitmap.createScaledBitmap(bitmap, bitmap.width / scale, bitmap.height / scale, true) else bitmap
        val pixels = IntArray(b.width * b.height)
        b.getPixels(pixels, 0, b.width, 0, 0, b.width, b.height)
        val source = com.google.zxing.RGBLuminanceSource(b.width, b.height, pixels)
        return runCatching {
            com.google.zxing.qrcode.QRCodeReader().decode(
                com.google.zxing.BinaryBitmap(com.google.zxing.common.HybridBinarizer(source)),
                mapOf(com.google.zxing.DecodeHintType.TRY_HARDER to true),
            ).text
        }.getOrNull()
    }

    /** Chrome's exported passwords (CSV), into the encrypted store. */
    private val importPasswordsFile = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        val passwords = LumaApp.instance.passwords
        if (uri == null || passwords == null) return@registerForActivityResult
        val text = runCatching { contentResolver.openInputStream(uri)?.use { it.readBytes().take(20 * 1024 * 1024).toByteArray().toString(Charsets.UTF_8) } }.getOrNull()
        val logins = ChromeImport.passwords(text ?: "").mapNotNull { l -> originOf(l.url)?.let { Triple(it, l.username, l.password) } }
        val added = passwords.import(logins)
        android.app.AlertDialog.Builder(this)
            .setTitle("Imported $added passwords")
            .setMessage("They are kept encrypted in Luma now. Delete the exported file: it holds your passwords unencrypted, for anyone who finds it.")
            .setPositiveButton("OK", null)
            .show()
    }

    /** A bookmarks file (Chrome on a computer: Bookmarks → Export). */
    private val importBookmarksFile = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@registerForActivityResult
        val text = runCatching { contentResolver.openInputStream(uri)?.use { it.readBytes().take(20 * 1024 * 1024).toByteArray().toString(Charsets.UTF_8) } }.getOrNull()
        val links = ChromeImport.bookmarks(text ?: "")
        val added = links.count { LumaApp.instance.bookmarks.addIfMissing(it.title, it.url) }
        Toast.makeText(this, "Imported $added bookmarks.", Toast.LENGTH_LONG).show()
    }

    fun importPasswords() = importPasswordsFile.launch(arrayOf("text/csv", "text/comma-separated-values", "text/plain", "application/octet-stream"))
    fun importBookmarks() = importBookmarksFile.launch(arrayOf("text/html", "application/octet-stream"))
    private var isDefaultBrowser by mutableStateOf(false)
    private var askDefaultOnStart by mutableStateOf(false)

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingGrant: ((Boolean) -> Unit)? = null

    private val fileChooser = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        fileCallback?.onReceiveValue(chosenFiles(result.resultCode, result.data))
        fileCallback = null
    }

    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        pendingGrant?.invoke(granted.values.isNotEmpty() && granted.values.any { it })
        pendingGrant = null
    }

    /** The computer's sync QR code, scanned (Settings → Sync). */
    private val syncScan = registerForActivityResult(ScanContract()) { result ->
        val text = result.contents ?: return@registerForActivityResult
        lifecycleScope.launch {
            val error = Sync.pair(text)
            if (error != null) Toast.makeText(this@MainActivity, error, Toast.LENGTH_LONG).show()
            else {
                Toast.makeText(this@MainActivity, "Paired. Syncing…", Toast.LENGTH_SHORT).show()
                syncSoon(force = true)
            }
        }
    }

    private var lastSync = 0L

    /** A sync when Luma comes to the front (at most once a minute), or now. */
    private fun syncSoon(force: Boolean = false) {
        if (Sync.computer == null) return
        val now = System.currentTimeMillis()
        if (!force && now - lastSync < 60_000) return
        lastSync = now
        lifecycleScope.launch {
            val error = Sync.syncNow(manager)
            if (force && error != null) Toast.makeText(this@MainActivity, error, Toast.LENGTH_LONG).show()
        }
    }

    fun scanSyncCode() {
        syncScan.launch(
            ScanOptions()
                .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                .setPrompt("Scan the code in Luma on your computer: Settings → Sync")
                .setBeepEnabled(false)
                .setOrientationLocked(false),
        )
    }

    private val defaultBrowserRequest = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        refreshDefaultBrowser()
    }

    override val activity: Activity get() = this

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val app = LumaApp.instance
        manager = TabManager(this)
        manager.restoreSession()
        Sync.load()
        refreshDefaultBrowser()
        val prefs = getSharedPreferences("state", Context.MODE_PRIVATE)
        if (!prefs.getBoolean("askedDefaultBrowser", false)) {
            prefs.edit().putBoolean("askedDefaultBrowser", true).apply()
            askDefaultOnStart = !isDefaultBrowser
        }
        handleIntent(intent)
        if (packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            chrome.enterPictureInPicture = ::enterPip
        }

        setContent {
            val settings = app.settings
            LaunchedEffect(settings.theme) { applyNightMode(settings.theme) }
            // Two-factor codes: no screenshots or screen recordings while shown,
            // and locked again as soon as the page closes.
            LaunchedEffect(chrome.overlay) {
                if (chrome.overlay == Overlay.TWO_FACTOR) {
                    window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
                } else {
                    window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
                    OtpVault.lock()
                }
            }
            LumaTheme(settings.theme) {
                Box(Modifier.fillMaxSize()) {
                    BackHandler(enabled = chrome.overlay == Overlay.NONE) { onBack() }
                    BrowserScreen(manager, chrome, onShare = ::share, onMakeDefault = ::makeDefaultBrowser, isDefaultBrowser = isDefaultBrowser)
                    when (chrome.overlay) {
                        Overlay.TABS -> TabSwitcher(manager, chrome)
                        Overlay.BOOKMARKS -> BookmarksPage(manager) { chrome.overlay = Overlay.NONE }
                        Overlay.HISTORY -> HistoryPage(manager) { chrome.overlay = Overlay.NONE }
                        Overlay.SETTINGS -> SettingsPage(
                            manager, isDefaultBrowser, ::makeDefaultBrowser,
                            onOpenUrl = { manager.newTab(url = it) },
                            onPairSync = ::scanSyncCode,
                            onPasswords = { unlock { chrome.overlay = Overlay.PASSWORDS } },
                            onImportPasswords = ::importPasswords,
                            onImportBookmarks = ::importBookmarks,
                            onTwoFactor = ::openTwoFactor,
                            onSyncNow = { syncSoon(force = true) },
                        ) { chrome.overlay = Overlay.NONE }
                        Overlay.READING -> ReadingListPage(manager) { chrome.overlay = Overlay.NONE }
                        Overlay.PASSWORDS -> PasswordsPage { chrome.overlay = Overlay.SETTINGS }
                        Overlay.TWO_FACTOR -> TwoFactorPage(
                            onScan = ::scanOtpCode,
                            onImportFile = ::importOtpFile,
                            onBackup = ::saveOtpBackup,
                            onAdd = ::addOtp,
                            onSave = ::saveOtp,
                        ) { chrome.overlay = Overlay.SETTINGS }
                        Overlay.READER -> chrome.article?.let { article ->
                            ReaderScreen(manager, article, private = manager.isPrivateMode) {
                                chrome.overlay = Overlay.NONE
                                chrome.article = null
                            }
                        }
                        Overlay.NONE -> Unit
                    }
                    customView?.let { view ->
                        BackHandler { hideCustomView() }
                        AndroidView(
                            factory = { context ->
                                FrameLayout(context).apply {
                                    setBackgroundColor(android.graphics.Color.BLACK)
                                    (view.parent as? ViewGroup)?.removeView(view)
                                    addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                                }
                            },
                            modifier = Modifier.fillMaxSize().background(Color.Black),
                        )
                    }
                }
                sitePrompt?.let { prompt -> SitePermissionDialog(prompt) }
                linkMenu?.let { menu -> LinkMenuDialog(menu) }
                passwordOffer?.let { offer ->
                    val done = { saved: Boolean? -> passwordOffer = null; offer.answer(saved) }
                    AlertDialog(
                        onDismissRequest = { done(false) },
                        title = { Text("Save password?") },
                        text = { Text("For ${offer.origin.substringAfter("://")}${if (offer.username.isNotEmpty()) " as ${offer.username}" else ""}. Kept encrypted on this phone.") },
                        confirmButton = { TextButton(onClick = { done(true) }) { Text("Save") } },
                        dismissButton = {
                            Row {
                                TextButton(onClick = { done(null) }) { Text("Never here") }
                                TextButton(onClick = { done(false) }) { Text("Not now") }
                            }
                        },
                    )
                }
                if (askDefaultOnStart) {
                    AlertDialog(
                        onDismissRequest = { askDefaultOnStart = false },
                        title = { Text("Make Luma your default browser?") },
                        text = { Text("Links from WhatsApp, mail and other apps then open in Luma, with Luma Shield blocking ads and trackers.") },
                        confirmButton = {
                            TextButton(onClick = { askDefaultOnStart = false; makeDefaultBrowser() }) { Text("Set as Default") }
                        },
                        dismissButton = { TextButton(onClick = { askDefaultOnStart = false }) { Text("Not Now") } },
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        refreshDefaultBrowser()
        manager.selectedTab?.webView?.onResume()
        syncSoon()
    }

    override fun onPause() {
        super.onPause()
        // Not only once Luma is off the screen (onStop): the question whether
        // to install its update shows over it, and then the phone ends it.
        manager.saveSession()
        LumaApp.instance.flushStores()
    }

    override fun onStop() {
        super.onStop()
        // Leaving Luma locks the two-factor codes (not for its own camera or file picker).
        if (!pickingOtp) {
            OtpVault.lock()
            if (chrome.overlay == Overlay.TWO_FACTOR) chrome.overlay = Overlay.SETTINGS
        }
        manager.saveSession()
        LumaApp.instance.flushStores()
    }

    override fun onDestroy() {
        super.onDestroy()
        manager.destroy()
    }

    private fun handleIntent(intent: Intent?) {
        intent ?: return
        when (intent.action) {
            Intent.ACTION_VIEW -> {
                val data = intent.dataString ?: return
                if (data.startsWith("http://") || data.startsWith("https://")) manager.openExternal(data)
            }
            Intent.ACTION_WEB_SEARCH, Intent.ACTION_SEARCH -> {
                val query = intent.getStringExtra(SearchManager.QUERY)?.takeIf { it.isNotBlank() } ?: return
                val tab = manager.newTab(private = false)
                manager.loadInput(tab, query)
            }
            Intent.ACTION_SEND -> {
                val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim()?.takeIf { it.isNotEmpty() } ?: return
                val url = Regex("https?://\\S+").find(text)?.value
                val tab = manager.newTab(private = false)
                if (url != null) manager.load(tab, url) else manager.loadInput(tab, text)
            }
        }
        chrome.overlay = Overlay.NONE
    }

    private fun onBack() {
        val tab = manager.selectedTab ?: return
        when {
            tab.canGoBack || tab.loadError != null && tab.webView?.url != null -> manager.goBack(tab)
            manager.isFromElsewhere(tab) -> {
                manager.close(tab)
                moveTaskToBack(true)
            }
            else -> moveTaskToBack(true)
        }
    }

    // region Default browser

    private fun refreshDefaultBrowser() {
        isDefaultBrowser = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val roles = getSystemService(RoleManager::class.java)
            roles?.isRoleHeld(RoleManager.ROLE_BROWSER) == true
        } else {
            false
        }
    }

    private fun makeDefaultBrowser() {
        val roles = getSystemService(RoleManager::class.java)
        if (roles != null && roles.isRoleAvailable(RoleManager.ROLE_BROWSER) && !roles.isRoleHeld(RoleManager.ROLE_BROWSER)) {
            runCatching { defaultBrowserRequest.launch(roles.createRequestRoleIntent(RoleManager.ROLE_BROWSER)) }
                .onSuccess { return }
        }
        // Some phones only offer it in their settings.
        runCatching { startActivity(Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS)) }
            .onFailure { notify("Choose Luma under Settings → Apps → Default apps → Browser.") }
    }

    // endregion

    private fun applyNightMode(theme: ThemeChoice) {
        // WebView pages follow the app's night mode (prefers-color-scheme).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val modes = getSystemService(UiModeManager::class.java) ?: return
            val mode = when (theme) {
                ThemeChoice.DARK -> UiModeManager.MODE_NIGHT_YES
                ThemeChoice.LIGHT -> UiModeManager.MODE_NIGHT_NO
                ThemeChoice.SYSTEM -> UiModeManager.MODE_NIGHT_AUTO
            }
            modes.setApplicationNightMode(mode)
        }
    }

    private fun share(url: String, title: String) {
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, url)
            putExtra(Intent.EXTRA_SUBJECT, title)
        }
        startActivity(Intent.createChooser(send, null))
    }

    // region Picture in picture

    private fun pipParams(autoEnter: Boolean): PictureInPictureParams =
        PictureInPictureParams.Builder()
            .setAspectRatio(Rational(16, 9))
            .apply { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setAutoEnterEnabled(autoEnter) }
            .build()

    private fun enterPip() {
        runCatching { enterPictureInPictureMode(pipParams(autoEnter = customView != null)) }
    }

    /** Before Android 12 there is no auto-enter: leaving with a full-screen video does it. */
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (customView != null && Build.VERSION.SDK_INT < Build.VERSION_CODES.S) enterPip()
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        chrome.pictureInPicture = isInPictureInPictureMode
    }

    // endregion

    // region BrowserHost

    override fun showCustomView(view: View, callback: WebChromeClient.CustomViewCallback) {
        if (customView != null) {
            callback.onCustomViewHidden()
            return
        }
        customView = view
        customViewCallback = callback
        // A video in full screen goes on in a small window when people leave Luma.
        setPictureInPictureParams(pipParams(autoEnter = true))
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }

    override fun hideCustomView() {
        val callback = customViewCallback
        customView = null
        customViewCallback = null
        setPictureInPictureParams(pipParams(autoEnter = false))
        WindowInsetsControllerCompat(window, window.decorView).show(WindowInsetsCompat.Type.systemBars())
        callback?.onCustomViewHidden()
    }

    override fun askSitePermission(prompt: SitePrompt) {
        sitePrompt?.answer?.invoke(false)
        sitePrompt = prompt
    }

    override fun chooseFiles(params: WebChromeClient.FileChooserParams, callback: ValueCallback<Array<Uri>>): Boolean {
        fileCallback?.onReceiveValue(null)
        fileCallback = callback
        return runCatching { fileChooser.launch(fileIntent(params)); true }.getOrElse {
            fileCallback = null
            callback.onReceiveValue(null)
            false
        }
    }

    /**
     * The picker for a page's file field. Unlike WebView's own intent it lets
     * people pick several files when the field takes several (photo prints,
     * albums), and it understands `accept` lists like `.jpg,.png`.
     */
    private fun fileIntent(params: WebChromeClient.FileChooserParams): Intent {
        val types = FileChoice.mimeTypes(params.acceptTypes)
        return Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = FileChoice.intentType(types)
            if (types.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE)
        }
    }

    /** Every file picked: several come as clip data, one as the data address. */
    private fun chosenFiles(resultCode: Int, data: Intent?): Array<Uri>? {
        if (resultCode != RESULT_OK || data == null) return null
        val clip = data.clipData
        val uris = if (clip != null && clip.itemCount > 0) {
            (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
        } else {
            listOfNotNull(data.data)
        }
        return uris.takeIf { it.isNotEmpty() }?.toTypedArray()
    }

    override fun showLinkMenu(menu: LinkMenu) {
        linkMenu = menu
    }

    override fun notify(message: String) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    }

    // endregion

    @androidx.compose.runtime.Composable
    private fun SitePermissionDialog(prompt: SitePrompt) {
        val what = prompt.kinds.joinToString(" and ") { if (it == "location") "location" else it }
        fun finish(allowed: Boolean) {
            sitePrompt = null
            if (!allowed) {
                prompt.answer(false)
                return
            }
            val needed = prompt.kinds.flatMap {
                when (it) {
                    "camera" -> listOf(Manifest.permission.CAMERA)
                    "microphone" -> listOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.MODIFY_AUDIO_SETTINGS)
                    else -> listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                }
            }
            val missing = needed.filter { ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED }
            if (missing.isEmpty()) {
                prompt.answer(true)
            } else {
                pendingGrant = prompt.answer
                permissions.launch(missing.toTypedArray())
            }
        }
        AlertDialog(
            onDismissRequest = { finish(false) },
            title = { Text("“${prompt.host.removePrefix("www.")}” wants to use your $what") },
            confirmButton = { TextButton(onClick = { finish(true) }) { Text("Allow") } },
            dismissButton = { TextButton(onClick = { finish(false) }) { Text("Don’t Allow") } },
        )
    }

    @androidx.compose.runtime.Composable
    private fun LinkMenuDialog(menu: LinkMenu) {
        val close = { linkMenu = null }
        AlertDialog(
            onDismissRequest = close,
            title = { Text(menu.linkUrl ?: menu.imageUrl ?: "", maxLines = 2) },
            text = {
                Column {
                    val link = menu.linkUrl
                    if (link != null) {
                        if (!menu.fromPrivate) {
                            TextButton(onClick = { close(); manager.newTab(url = link, private = false, select = false); notify("Opened in a new tab") }) {
                                Text("Open in New Tab")
                            }
                        }
                        if (manager.privateTabsSupported) {
                            TextButton(onClick = { close(); manager.newTab(url = link, private = true, select = !menu.fromPrivate) }) {
                                Text(if (menu.fromPrivate) "Open in New Private Tab" else "Open in Private Tab")
                            }
                        }
                        TextButton(onClick = { close(); copy(link) }) { Text("Copy Link") }
                        TrackingParams.strip(link)?.let { clean ->
                            TextButton(onClick = { close(); copy(clean) }) { Text("Copy Link Without Tracking") }
                        }
                        TextButton(onClick = { close(); share(link, link) }) { Text("Share Link") }
                    }
                    val image = menu.imageUrl
                    if (image != null && (image.startsWith("http://") || image.startsWith("https://"))) {
                        TextButton(onClick = { close(); manager.newTab(url = image, private = menu.fromPrivate) }) { Text("Open Image") }
                        TextButton(onClick = { close(); manager.download(image, null, null, null, manager.selectedTab) }) {
                            Text("Save Image")
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = close) { Text("Cancel") } },
        )
    }

    private fun copy(text: String) {
        val clipboard = getSystemService(ClipboardManager::class.java)
        clipboard?.setPrimaryClip(ClipData.newPlainText("Link", text))
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) notify("Link copied")
    }
}
