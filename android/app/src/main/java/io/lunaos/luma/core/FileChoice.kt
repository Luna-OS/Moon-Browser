package io.lunaos.luma.core

import android.webkit.MimeTypeMap

/**
 * What a page's `<input type="file" accept="…">` asks for, as MIME types
 * Android's pickers understand. Sites write "image/" plus a star, ".jpg,.png", or
 * several at once (`image/jpeg, image/png`); WebView hands them over
 * unsplit, and an extension is no MIME type at all. Unknown or empty:
 * anything.
 */
object FileChoice {
    fun mimeTypes(accept: Array<String>?, mimeOfExtension: (String) -> String? = ::systemMime): List<String> {
        val out = LinkedHashSet<String>()
        for (raw in accept.orEmpty()) {
            for (part in raw.split(',', ';')) {
                val item = part.trim().lowercase()
                when {
                    item.isEmpty() -> Unit
                    item.startsWith(".") -> mimeOfExtension(item.removePrefix("."))?.let { out += it }
                    item.contains('/') -> out += item
                }
            }
        }
        return if (out.isEmpty()) listOf("*/*") else out.toList()
    }

    /** One type for the picker's intent: a single one as is, several of one kind as that kind with a star. */
    fun intentType(types: List<String>): String {
        if (types.size == 1) return types[0]
        val kinds = types.map { it.substringBefore('/') }.toSet()
        return if (kinds.size == 1) "${kinds.first()}/*" else "*/*"
    }

    private fun systemMime(extension: String): String? =
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
}
