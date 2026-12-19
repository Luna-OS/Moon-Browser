package io.lunaos.luma.browser

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Environment
import android.provider.MediaStore
import android.webkit.WebView
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Screenshots and translating, from the menu (as on the desktop). */
object PageTools {
    /**
     * What is in view of the page, saved to Pictures/Luma (the gallery shows
     * it). Returns false where nothing could be taken.
     */
    fun screenshot(context: Context, wv: WebView): Boolean {
        if (wv.width <= 0 || wv.height <= 0) return false
        val bitmap = Bitmap.createBitmap(wv.width, wv.height, Bitmap.Config.ARGB_8888)
        wv.draw(Canvas(bitmap))
        val name = "Luma Screenshot " + SimpleDateFormat("yyyy-MM-dd HH.mm.ss", Locale.ROOT).format(Date()) + ".png"
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, name)
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
            put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Luma")
        }
        val resolver = context.contentResolver
        val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return false
        return runCatching {
            resolver.openOutputStream(uri)?.use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) } == true
        }.getOrElse {
            resolver.delete(uri, null, null)
            false
        }.also { bitmap.recycle() }
    }

    /** The page through Google Translate, into the phone's language. */
    fun translateUrl(url: String, language: String = Locale.getDefault().language): String {
        val to = if (language == "zh") "zh-CN" else language.ifBlank { "en" }
        return "https://translate.google.com/translate?sl=auto&tl=$to&u=" + URLEncoder.encode(url, "UTF-8")
    }
}
