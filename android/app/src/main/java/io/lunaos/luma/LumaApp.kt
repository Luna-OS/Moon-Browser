package io.lunaos.luma

import android.app.Application
import io.lunaos.luma.data.AppSettings
import io.lunaos.luma.data.BookmarkStore
import io.lunaos.luma.data.HistoryStore
import io.lunaos.luma.data.SearchHistoryStore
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
    lateinit var shield: Shield
        private set

    override fun onCreate() {
        super.onCreate()
        instance = this
        settings = AppSettings(this)
        val data = File(filesDir, "data")
        bookmarks = BookmarkStore(File(data, "bookmarks.json"))
        history = HistoryStore(File(data, "history.json"))
        searches = SearchHistoryStore(File(data, "searches.json"))
        shield = Shield(this)
        shield.start(settings.annoyances)
    }

    fun flushStores() {
        bookmarks.flush()
        history.flush()
        searches.flush()
    }

    companion object {
        lateinit var instance: LumaApp
            private set
    }
}
