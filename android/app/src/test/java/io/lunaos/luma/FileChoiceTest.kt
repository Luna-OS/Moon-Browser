package io.lunaos.luma

import io.lunaos.luma.core.FileChoice
import org.junit.Assert.assertEquals
import org.junit.Test

class FileChoiceTest {
    private val mimes = mapOf("jpg" to "image/jpeg", "jpeg" to "image/jpeg", "png" to "image/png", "pdf" to "application/pdf")
    private fun types(vararg accept: String) = FileChoice.mimeTypes(arrayOf(*accept)) { mimes[it] }

    @Test
    fun acceptListsBecomeMimeTypes() {
        // As photo services write them: one string, several types, extensions.
        assertEquals(listOf("image/jpeg", "image/png"), types("image/jpeg, image/png"))
        assertEquals(listOf("image/jpeg", "image/png"), types(".jpg,.jpeg,.png"))
        assertEquals(listOf("image/*"), types("image/*"))
        assertEquals(listOf("image/jpeg", "application/pdf"), types(".JPG", "application/pdf"))
    }

    @Test
    fun nothingOrUnknownMeansAnything() {
        assertEquals(listOf("*/*"), FileChoice.mimeTypes(null) { null })
        assertEquals(listOf("*/*"), types(""))
        assertEquals(listOf("*/*"), types(".unknownext"))
    }

    @Test
    fun oneIntentTypeForThePicker() {
        assertEquals("image/png", FileChoice.intentType(listOf("image/png")))
        assertEquals("image/*", FileChoice.intentType(listOf("image/jpeg", "image/png")))
        assertEquals("*/*", FileChoice.intentType(listOf("image/jpeg", "application/pdf")))
    }
}
