package br.com.saimo.tv.celular

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class OrdemPorAnoTest {
    @Test
    fun preservaOrdemInclusiveNosEmpates() {
        val catalogo = List(5000) { i -> i to ((i * 97) % 11) }
        for (limite in listOf(1, 25, 30)) {
            val fila = mutableListOf<Pair<Int, Int>>()
            for (item in catalogo) {
                inserirPorAno(fila, limite, item) { it.second }
                assertTrue(fila.size <= limite)
            }
            assertEquals(catalogo.sortedByDescending { it.second }.take(limite), fila)
        }
    }
}
