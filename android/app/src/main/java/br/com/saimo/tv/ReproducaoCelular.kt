package br.com.saimo.tv

import android.content.Context
import android.net.ConnectivityManager
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer

/** Perfil escolhido na abertura. O LoadControl continua regulando cada carga em tempo e bytes. */
internal data class PerfilBuffer(
    val minimo: Int, val maximo: Int, val inicio: Int, val retomada: Int, val mib: Int
) {
    companion object {
        fun escolher(aoVivo: Boolean, perfil: String?, modo: String?, medida: Boolean,
                     modesto: Boolean, heapMiB: Int): PerfilBuffer {
            val estavel = perfil == "stable" || (perfil == "auto" && medida && modo != "battery")
            val bateria = modo == "battery"
            val inicio = when {
                modo == "performance" && !medida -> 1000
                aoVivo -> 1200
                medida -> 2200
                else -> 1600
            }
            val alvo = when {
                aoVivo -> if (estavel) 32 else 24
                estavel -> 80
                bateria -> 32
                else -> 48
            }
            // Deixa espaço para capas, listas, codecs e demais alocações do app.
            val mib = minOf(alvo, if (modesto) 24 else 80, (heapMiB / 5).coerceAtLeast(8))
            return when {
                aoVivo && estavel -> PerfilBuffer(12000, 35000, inicio, 3500, mib)
                aoVivo -> PerfilBuffer(8000, 25000, inicio, 2500, mib)
                estavel -> PerfilBuffer(45000, 120000, inicio, 5000, mib)
                bateria -> PerfilBuffer(15000, 30000, inicio, 3500, mib)
                else -> PerfilBuffer(25000, 60000, inicio, 3500, mib)
            }
        }
    }
}

@UnstableApi
internal class ReproducaoCelular(context: Context) {
    private val prefs = context.getSharedPreferences("android_performance", Context.MODE_PRIVATE)
    val recuperar = prefs.getBoolean("recovery", true)
    val diagnostico = prefs.getBoolean("diagnostics", false)

    fun buffer(context: Context, aoVivo: Boolean): DefaultLoadControl {
        val medida = runCatching {
            context.getSystemService(ConnectivityManager::class.java)?.isActiveNetworkMetered
        }.getOrNull() ?: true
        val modo = prefs.getString("mode", "auto")
        val economia = modo == "auto" &&
            context.getSystemService(android.os.PowerManager::class.java)?.isPowerSaveMode == true
        val perfil = PerfilBuffer.escolher(
            aoVivo, prefs.getString("buffer", "auto"), if (economia) "battery" else modo,
            medida, Aparelho.memoriaModesta, (Runtime.getRuntime().maxMemory() / 1048576L).toInt()
        )
        return DefaultLoadControl.Builder()
            .setBufferDurationsMs(perfil.minimo, perfil.maximo, perfil.inicio, perfil.retomada)
            .setTargetBufferBytes(perfil.mib * 1024 * 1024)
            .setPrioritizeTimeOverSizeThresholds(false)
            .build()
    }

    fun dados(p: ExoPlayer): String {
        if (!diagnostico) return ""
        val perdidos = p.videoDecoderCounters?.droppedBufferCount ?: 0
        return " · Buffer ${p.totalBufferedDuration / 1000}s · Perdas $perdidos"
    }
}
