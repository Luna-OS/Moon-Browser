package io.lunaos.luma

import io.lunaos.luma.browser.PageTools
import io.lunaos.luma.core.FieldContrast
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PageToolsTest {
    @Test
    fun translatesThroughGoogleIntoThePhonesLanguage() {
        assertEquals(
            "https://translate.google.com/translate?sl=auto&tl=de&u=https%3A%2F%2Fmoon.example%2Fa%3Fb%3D1",
            PageTools.translateUrl("https://moon.example/a?b=1", "de"),
        )
        assertTrue(PageTools.translateUrl("https://x.example/", "zh").contains("tl=zh-CN"))
    }

    @Test
    fun theReadableTypingScriptIsTheDesktopOne() {
        // Generated from src/main/field-contrast.ts: the same checks on both.
        assertTrue(FieldContrast.SCRIPT.contains("__lumaFieldContrast"))
        assertTrue(FieldContrast.SCRIPT.contains("-webkit-text-fill-color"))
    }
}
