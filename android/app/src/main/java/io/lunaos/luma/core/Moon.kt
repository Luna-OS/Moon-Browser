package io.lunaos.luma.core

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.roundToInt

data class MoonPhaseInfo(
    /** Days since the last new moon. */
    val age: Double,
    /** Position in the cycle, 0 = new, 0.5 = full. */
    val phase: Double,
    /** Lit share of the disc, 0 … 1. */
    val illumination: Double,
    val name: String,
    val waxing: Boolean,
)

/**
 * Today's moon phase for the new tab page, from the mean synodic month:
 * accurate to well under a day. Ported from the desktop app (`src/shared/moon.ts`).
 */
object Moon {
    private const val SYNODIC_MONTH = 29.530588853
    /** A known new moon: 2000-01-06 18:14 UTC, in seconds since 1970. */
    private const val REFERENCE_NEW_MOON = 947_182_440.0
    private const val DAY = 86_400.0

    private val names = listOf(
        "New moon", "Waxing crescent", "First quarter", "Waxing gibbous",
        "Full moon", "Waning gibbous", "Last quarter", "Waning crescent",
    )

    fun phase(epochMillis: Long): MoonPhaseInfo {
        val days = (epochMillis / 1000.0 - REFERENCE_NEW_MOON) / DAY
        var age = days % SYNODIC_MONTH
        if (age < 0) age += SYNODIC_MONTH
        if (age >= SYNODIC_MONTH) age = 0.0
        val phase = age / SYNODIC_MONTH
        val illumination = (1 - cos(2 * PI * phase)) / 2
        // Each named phase spans an eighth of the cycle, centered on its point.
        val index = (phase * 8).roundToInt() % 8
        return MoonPhaseInfo(age, phase, illumination, names[index], phase < 0.5)
    }

    fun greeting(hour: Int): String = when {
        hour < 5 -> "Good night"
        hour < 12 -> "Good morning"
        hour < 18 -> "Good afternoon"
        hour < 22 -> "Good evening"
        else -> "Good night"
    }
}
