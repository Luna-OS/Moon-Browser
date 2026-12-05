package io.lunaos.luma.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.unit.Dp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

private object MoonPalette {
    val glow = Color(0xFFB9AEFB)
    val dark = Color(0xFF221B47)
    val litCore = Color(0xFFFDFBFF)
    val litMid = Color(0xFFDDD6FF)
    val litEdge = Color(0xFFA89CF2)
    val crater = Color(0xFF8F82E0)
}

/**
 * A moon whose lit part follows [phase] (0 = new, 0.5 = full): lit from the
 * right while waxing and from the left while waning, as seen from the north.
 * The same drawing as the desktop app and iOS (a 40-unit box, disc radius 17).
 */
@Composable
fun MoonPhase(phase: Double, size: Dp, modifier: Modifier = Modifier) {
    val p = ((phase % 1) + 1) % 1
    val lit = (1 - cos(2 * PI * p)) / 2
    val waxing = p < 0.5
    Canvas(modifier.size(size)) {
        val unit = this.size.minDimension / 40f
        val center = Offset(this.size.width / 2, this.size.height / 2)
        val radius = 17 * unit
        drawCircle(
            Brush.radialGradient(
                listOf(MoonPalette.glow.copy(alpha = (0.1 + 0.3 * lit).toFloat()), Color.Transparent),
                center = center, radius = 20 * unit,
            ),
            radius = 20 * unit,
        )
        drawCircle(MoonPalette.dark, radius = radius, center = center)
        drawCircle(MoonPalette.glow.copy(alpha = 0.35f), radius = radius, center = center, style = Stroke(maxOf(0.5f, unit)))

        val direction = if (waxing) 1f else -1f
        val terminator = (1 - 2 * lit).toFloat()
        val steps = 48
        val path = Path()
        for (i in 0..steps) {
            val t = PI * i / steps
            val x = center.x + direction * radius * sin(t).toFloat()
            val y = center.y - radius * cos(t).toFloat()
            if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
        }
        for (i in steps downTo 0) {
            val t = PI * i / steps
            path.lineTo(center.x + direction * terminator * radius * sin(t).toFloat(), center.y - radius * cos(t).toFloat())
        }
        path.close()
        clipPath(path) {
            drawCircle(
                Brush.radialGradient(
                    listOf(MoonPalette.litCore, MoonPalette.litMid, MoonPalette.litEdge),
                    center = Offset(this.size.width * 0.38f, this.size.height * 0.32f),
                    radius = 27 * unit,
                ),
                radius = radius, center = center,
            )
            fun crater(x: Float, y: Float, r: Float, alpha: Float) =
                drawCircle(MoonPalette.crater.copy(alpha = alpha), radius = r * unit, center = Offset(x * unit, y * unit))
            crater(25f, 14f, 2.6f, 0.28f)
            crater(29f, 24f, 1.8f, 0.25f)
            crater(20f, 27f, 3.2f, 0.20f)
            crater(13f, 17f, 1.6f, 0.22f)
        }
    }
}

private data class Star(val x: Float, val y: Float, val radius: Float, val alpha: Float)

/** A fixed star field (deterministic, so it never jumps between frames). */
private val stars: List<Star> = run {
    var seed = 0x4C554D41L
    fun next(): Float {
        seed = seed * 6364136223846793005L + 1442695040888963407L
        return ((seed ushr 33) % 10_000).toFloat() / 10_000f
    }
    List(90) {
        val x = next(); val y = next(); val size = next(); val glow = next()
        Star(x, y, 0.5f + size * 0.9f, (0.15f + glow * 0.55f) * (1 - 0.6f * y))
    }
}

/** The night sky: night950 → night800, a faint violet haze and quiet stars. */
@Composable
fun SkyBackground(modifier: Modifier = Modifier, content: @Composable () -> Unit = {}) {
    Box(modifier) {
        Canvas(Modifier.fillMaxSize()) {
            drawRect(Brush.verticalGradient(listOf(LumaPalette.night950, LumaPalette.night800)))
            drawRect(
                Brush.radialGradient(
                    listOf(LumaPalette.violet700.copy(alpha = 0.35f), Color.Transparent),
                    center = Offset(size.width / 2, 0f), radius = maxOf(size.width, 520f),
                )
            )
            val density = this.density
            for (star in stars) {
                drawCircle(
                    Color.White.copy(alpha = star.alpha),
                    radius = star.radius * density,
                    center = Offset(star.x * size.width, star.y * size.height),
                )
            }
        }
        content()
    }
}
