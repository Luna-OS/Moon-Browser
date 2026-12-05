package io.lunaos.luma.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import io.lunaos.luma.data.ThemeChoice

/**
 * Luma's night-sky palette: the same tokens as the desktop app
 * (src/renderer/theme/tokens.css) and iOS.
 */
@Immutable
data class LumaColors(
    val isDark: Boolean,
    val bg: Color,
    val text: Color,
    val textMuted: Color,
    val textFaint: Color,
    val border: Color,
    val accent: Color,
    val solid: Color,
    val popover: Color,
    val inset: Color,
    val selected: Color,
    val warning: Color,
    val danger: Color,
    val success: Color,
    private val frameNormal: Color,
    private val framePrivate: Color,
    private val toolbarNormal: Color,
    private val toolbarPrivate: Color,
    private val omniboxNormal: Color,
    private val omniboxPrivate: Color,
) {
    fun frame(isPrivate: Boolean) = if (isPrivate) framePrivate else frameNormal
    fun toolbar(isPrivate: Boolean) = if (isPrivate) toolbarPrivate else toolbarNormal
    fun omnibox(isPrivate: Boolean) = if (isPrivate) omniboxPrivate else omniboxNormal
}

object LumaPalette {
    val night950 = Color(0xFF0B0920)
    val night900 = Color(0xFF141030)
    val night800 = Color(0xFF1D1742)
    val violet700 = Color(0xFF3B2E6B)
    val lavender400 = Color(0xFFB9AEFB)
    val lavender300 = Color(0xFFD6CFFD)
    val cream100 = Color(0xFFFBF7F0)
}

private val NightColors = LumaColors(
    isDark = true,
    bg = Color(0xFF0B0920),
    text = Color(0xFFFBF7F0),
    textMuted = Color(0x9EFBF7F0),
    textFaint = Color(0x80FBF7F0),
    border = Color(0x2EB9AEFB),
    accent = Color(0xFFD6CFFD),
    solid = Color(0xFF141030),
    popover = Color(0xFF181338),
    inset = Color(0x8C0B0920),
    selected = Color(0x26B9AEFB),
    warning = Color(0xFFF3C766),
    danger = Color(0xFFF28B92),
    success = Color(0xFF7FE3C6),
    frameNormal = Color(0xFF0B0920),
    framePrivate = Color(0xFF1D1742),
    toolbarNormal = Color(0xFF141030),
    toolbarPrivate = Color(0xFF251D52),
    omniboxNormal = Color(0xFF0E0B26),
    omniboxPrivate = Color(0xFF1A1440),
)

private val DayColors = LumaColors(
    isDark = false,
    bg = Color(0xFFF5F2FB),
    text = Color(0xFF1C1733),
    textMuted = Color(0xBD1C1733),
    textFaint = Color(0xA11C1733),
    border = Color(0x293B2E6B),
    accent = Color(0xFF5B4BC4),
    solid = Color(0xFFFFFFFF),
    popover = Color(0xFFFFFFFF),
    inset = Color(0xFFF5F4F8),
    selected = Color(0x247D6DE0),
    warning = Color(0xFFA86B00),
    danger = Color(0xFFC2323D),
    success = Color(0xFF1D7D65),
    frameNormal = Color(0xFFECE7F7),
    framePrivate = Color(0xFFDDD5F5),
    toolbarNormal = Color(0xFFF7F4FD),
    toolbarPrivate = Color(0xFFEBE5FB),
    omniboxNormal = Color(0xFFFFFFFF),
    omniboxPrivate = Color(0xFFFFFFFF),
)

val LocalLumaColors = staticCompositionLocalOf { NightColors }

object Luma {
    val colors: LumaColors
        @Composable get() = LocalLumaColors.current
}

@Composable
fun isNight(theme: ThemeChoice): Boolean = when (theme) {
    ThemeChoice.DARK -> true
    ThemeChoice.LIGHT -> false
    ThemeChoice.SYSTEM -> isSystemInDarkTheme()
}

@Composable
fun LumaTheme(theme: ThemeChoice, content: @Composable () -> Unit) {
    val dark = isNight(theme)
    val colors = if (dark) NightColors else DayColors
    val scheme = if (dark) {
        darkColorScheme(
            primary = colors.accent,
            onPrimary = LumaPalette.night950,
            background = colors.bg,
            onBackground = colors.text,
            surface = colors.solid,
            onSurface = colors.text,
            surfaceVariant = colors.popover,
            onSurfaceVariant = colors.textMuted,
            surfaceContainer = colors.popover,
            surfaceContainerHigh = colors.popover,
            surfaceContainerHighest = LumaPalette.night800,
            outline = colors.border,
            error = colors.danger,
            secondaryContainer = colors.selected,
            onSecondaryContainer = colors.text,
        )
    } else {
        lightColorScheme(
            primary = colors.accent,
            onPrimary = Color.White,
            background = colors.bg,
            onBackground = colors.text,
            surface = colors.solid,
            onSurface = colors.text,
            surfaceVariant = colors.inset,
            onSurfaceVariant = colors.textMuted,
            surfaceContainer = colors.popover,
            surfaceContainerHigh = colors.popover,
            surfaceContainerHighest = colors.inset,
            outline = colors.border,
            error = colors.danger,
            secondaryContainer = colors.selected,
            onSecondaryContainer = colors.text,
        )
    }
    CompositionLocalProvider(LocalLumaColors provides colors) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}
