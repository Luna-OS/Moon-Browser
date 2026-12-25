package io.lunaos.luma

import android.app.Application
import android.widget.Toast
import io.lunaos.luma.data.AppSettings
import io.lunaos.luma.data.BookmarkStore
import io.lunaos.luma.data.HistoryStore
import io.lunaos.luma.data.KeystoreCipher
import io.lunaos.luma.data.NeverSaveStore
import io.lunaos.luma.data.PasswordStore
import io.lunaos.luma.data.HiddenPartStore
import io.lunaos.luma.data.ReadingStore
import io.lunaos.luma.data.SearchHistoryStore
import io.lunaos.luma.data.StoreCipher
import io.lunaos.luma.data.TombstoneStore
import io.lunaos.luma.shield.Shield
import java.io.File

/** The app's long-lived parts: settings, the stores and Luma Shield. */
class LumaApp : Application() {
    lateinit var settings: AppSettings
        private set
    lateinit var bookmarks: BookmarkStore
        private set
    lateinit var history: HistoryStore
        private set
    lateinit var searches: SearchHistoryStore
        private set
    lateinit var reading: ReadingStore
        private set
    /** Parts of websites hidden by hand. */
    lateinit var hidden: HiddenPartStore
        private set
    /** Saved passwords; null where the Keystore can't encrypt them (then none are kept). */
    var passwords: PasswordStore? = null
        private set
    var neverSave: NeverSaveStore? = null
        private set
    /** Removals made here, for sync. */
    lateinit var syncRemoved: TombstoneStore
        private set
    lateinit var shield: Shield
        private set
    /** Encrypts the history, bookmarks, searches and open tabs; null if the Keystore fails. */
    var cipher: StoreCipher? = null
        private set

    override fun onCreate() {
        super.onCreate()
        instance = this
        settings = AppSettings(this)
        val data = File(filesDir, "data")
        cipher = runCatching { KeystoreCipher() }.getOrNull()
        io.lunaos.luma.data.OtpVault.init(data, cipher)
        bookmarks = BookmarkStore(File(data, "bookmarks.json"), cipher)
        history = HistoryStore(File(data, "history.json"), cipher)
        searches = SearchHistoryStore(File(data, "searches.json"), cipher)
        reading = ReadingStore(File(data, "reading.json"), cipher)
        hidden = HiddenPartStore(File(data, "hidden-parts.json"), cipher)
        syncRemoved = TombstoneStore(File(data, "sync-removed.json"), cipher)
        cipher?.let {
            passwords = PasswordStore(File(data, "passwords.json"), it)
            neverSave = NeverSaveStore(File(data, "never-save.json"), it)
        }
        bookmarks.onRemoved = { syncRemoved.add("bookmark", it) }
        reading.onRemoved = { syncRemoved.add("reading", it) }
        shield = Shield(this)
        shield.start(settings.annoyances)
    }

    /** A short message at the bottom of the screen. */
    fun notifyUser(text: String) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show()
    }

    fun flushStores() {
        bookmarks.flush()
        history.flush()
        searches.flush()
        reading.flush()
        hidden.flush()
        syncRemoved.flush()
        passwords?.flush()
        neverSave?.flush()
    }

    companion object {
        lateinit var instance: LumaApp
            private set
    }
}
