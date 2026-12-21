package br.com.saimo.tv.celular

import android.app.Activity
import android.content.Context
import android.os.PowerManager
import br.com.saimo.tv.Painel

/** Preferências do aparelho, independentes dos perfis e das listas. */
internal object Desempenho {
    private fun prefs(c: Context) = c.getSharedPreferences("android_performance", Context.MODE_PRIVATE)
    private val modos = linkedMapOf("auto" to "Automático", "performance" to "Alto desempenho", "battery" to "Economia de bateria")
    private val buffers = linkedMapOf("auto" to "Automático", "balanced" to "Equilibrado", "stable" to "Estabilidade máxima")

    fun economia(c: Context): Boolean = when (prefs(c).getString("mode", "auto")) {
        "battery" -> true
        "performance" -> false
        else -> c.getSystemService(PowerManager::class.java)?.isPowerSaveMode == true
    }

    fun animar(c: Context) = prefs(c).getBoolean("animations", true) && !economia(c)

    fun antecipar(c: Context) = when {
        economia(c) -> 1
        prefs(c).getString("mode", "auto") == "performance" -> 4
        else -> 2
    }

    fun abrir(tela: Activity) {
        val p = prefs(tela)
        fun escolha(titulo: String, chave: String, opcoes: Map<String, String>): Painel.Item {
            val atual = p.getString(chave, "auto") ?: "auto"
            return Painel.Item(titulo, opcoes[atual]) {
                Painel.mostrar(tela, titulo, opcoes.map { (id, nome) ->
                    Painel.Item(nome, marcado = atual == id) {
                        p.edit().putString(chave, id).apply()
                        abrir(tela)
                    }
                })
            }
        }
        fun alternar(titulo: String, chave: String, padrao: Boolean): Painel.Item {
            val ligado = p.getBoolean(chave, padrao)
            return Painel.Item(titulo, if (ligado) "Ativado" else "Desativado", marcado = ligado) {
                p.edit().putBoolean(chave, !ligado).apply()
                abrir(tela)
            }
        }
        Painel.mostrar(tela, "Desempenho", listOf(
            escolha("Modo", "mode", modos),
            escolha("Buffer", "buffer", buffers),
            alternar("Recuperação automática", "recovery", true),
            alternar("Animações de capas e controles", "animations", true),
            alternar("Diagnóstico de reprodução", "diagnostics", false),
        ), subtitulo = "A economia reduz o carregamento antecipado e desativa animações. No automático, acompanha a economia do Android.")
    }
}
