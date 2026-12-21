package br.com.saimo.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PerfilBufferTest {
    @Test
    fun respeitaLimitesDeTempoEMemoria() {
        val estados = listOf(false, true)
        for (aoVivo in estados) for (medida in estados) for (modesto in estados)
            for (perfil in listOf("auto", "balanced", "stable"))
                for (modo in listOf("auto", "battery", "performance"))
                    for (heap in listOf(64, 128, 256, 512)) {
                        val b = PerfilBuffer.escolher(aoVivo, perfil, modo, medida, modesto, heap)
                        assertTrue(b.inicio in 1..b.minimo)
                        assertTrue(b.retomada in b.inicio..b.minimo)
                        assertTrue(b.minimo <= b.maximo)
                        assertTrue(b.mib in 1..(heap / 5))
                        if (modesto) assertTrue(b.mib <= 24)
                    }
    }

    @Test
    fun automaticoAdaptaEEquilibradoRespeitaEscolha() {
        fun perfil(medida: Boolean, nome: String) =
            PerfilBuffer.escolher(false, nome, "auto", medida, false, 512)
        assertEquals(perfil(true, "stable"), perfil(true, "auto"))
        assertEquals(perfil(false, "balanced"), perfil(false, "auto"))
        assertTrue(perfil(true, "auto").retomada > perfil(true, "balanced").retomada)
    }
}
