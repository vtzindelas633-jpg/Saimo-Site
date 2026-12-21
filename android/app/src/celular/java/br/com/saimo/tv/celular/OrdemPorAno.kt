package br.com.saimo.tv.celular

/** Mantém apenas o prefixo da ordenação estável por ano, do mais novo ao mais antigo. */
internal inline fun <T> inserirPorAno(fila: MutableList<T>, limite: Int, item: T, ano: (T) -> Int) {
    val atual = ano(item)
    if (fila.size == limite && atual <= ano(fila.last())) return
    val i = fila.indexOfFirst { ano(it) < atual }
    if (i < 0) fila.add(item) else fila.add(i, item)
    if (fila.size > limite) fila.removeAt(limite)
}
