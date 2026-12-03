package com.gaby.rika

/**
 * Prepara el texto de Gemini para decirlo en voz alta:
 * quita markdown/emojis/enlaces, lo parte en trozos cortos (para que la voz empiece rapido)
 * y maneja las etiquetas de emocion de Fish Audio como [excited].
 */
object SpeechText {

    const val DEFAULT_TAG = "[excited]"

    /** Etiqueta de emocion valida: [excited], [soft tone], [very excited]... */
    private val tag = Regex("\\[[A-Za-z][A-Za-z ]{0,28}]")
    private val leadingTag = Regex("^\\s*\\[[A-Za-z][A-Za-z ]{0,28}]")
    private val anyBracket = Regex("\\[[^\\]]*]")

    /** Corta en fin de oracion, pero no en abreviaturas de una letra como "p. m.". */
    private val sentenceEnd = Regex("(?<=[.!?…])(?<!\\b\\p{L}\\.)\\s+")

    fun clean(raw: String): String {
        var s = raw.replace("\r", "")
        s = s.replace(Regex("\\[([^\\]]+)]\\((https?://[^)]+)\\)"), "$1") // [texto](url)
        s = s.replace(Regex("https?://\\S+"), "")
        s = s.replace(Regex("\\[[^\\]]*\\d[^\\]]*]"), "") // citas tipo [1]
        s = s.replace(Regex("[*_#`~|>]"), "")
        val lines = s.split("\n")
            .map { it.trim().replace(Regex("^([-•·]|\\d+[.)])\\s+"), "").trim() }
            .filter { it.isNotEmpty() }
        s = lines.joinToString(" ") { if (it.last() in ".!?…:;,]") it else "$it." }
        s = removeEmoji(s)
        return s.replace(Regex("\\s+"), " ").trim()
    }

    // ---------------- Sin apodos ----------------

    /** Apodos de cariño que Rika nunca debe usar para llamarte. */
    private const val PET =
        "mi vida mía|mi amor|amor mío|amor mio|amorcito|mi amorcito|amor|mi vida|vida mía|mi cielo|cielito|cielo|mi corazón|mi corazon|" +
            "corazoncito|corazón|corazon|mi cariño|cariñito|cariño|carino|mi rey|mi reina|reinita|mi niña|mi nena|nena|" +
            "mi bebé|mi bebe|bebé|bebe|mi tesoro|tesoro|mi sol|preciosa|precioso|guapa|guapo|linda|lindo|hermosa|hermoso|" +
            "bonita|chula|chulo"

    /** Los que solo son apodo (no adjetivos): se quitan tambien al inicio de la frase. */
    private const val PET_NOUN =
        "mi amor|amor mío|amor mio|amorcito|mi amorcito|amor|mi vida|mi cielo|cielito|cielo|mi corazón|mi corazon|" +
            "corazoncito|corazón|corazon|mi cariño|cariñito|cariño|carino|mi rey|mi reina|reinita|mi niña|mi nena|nena|" +
            "mi bebé|mi bebe|bebé|bebe|mi tesoro|tesoro"

    private const val END = "(?=\\s*[,.;:!?¡¿…)]|\\s*$)"
    private val petAfterComma = Regex("(?iu),\\s*(?:$PET)$END")
    private val petAfterGreeting = Regex(
        "(?iu)((?<!\\p{L})(?:hola|holi|claro|ay|oye|listo|gracias|va|sí|si|bueno|ok|okey|buenos días|buenas tardes|buenas noches|" +
            "con gusto|de nada|perfecto|uy|wow|ándale|andale|órale|orale))\\s+(?:$PET)$END"
    )
    private val petAtStart = Regex("(?iu)(^|[.!?…]\\s+|[¡¿]\\s*|\\]\\s*)(?:$PET_NOUN)\\s*,\\s*")

    /** Quita «mi amor», «cariño», «linda»... cuando son para llamarte (no "una canción de amor"). */
    fun noPetNames(text: String): String {
        var s = text
        s = petAfterComma.replace(s, "")
        s = petAfterGreeting.replace(s, "$1")
        s = petAtStart.replace(s) { m ->
            val lead = m.groupValues[1]
            // Lo que sigue empieza con mayuscula: "Mi amor, son..." -> "Son..."
            lead + "\u0000"
        }
        s = Regex("\u0000(\\p{L})").replace(s) { it.groupValues[1].uppercase() }.replace("\u0000", "")
        // Signos que quedaron solos: "¡!" , "¡ ," ...
        s = s.replace(Regex("¡\\s*!"), "").replace(Regex("¿\\s*\\?"), "")
        return s.replace(Regex("\\s+([,.!?…])"), "$1").replace(Regex("\\s{2,}"), " ").trim()
    }

    /** Texto sin etiquetas, para mostrar en pantalla o para la voz del sistema. */
    fun stripTags(s: String): String =
        anyBracket.replace(s, "")
            .replace(Regex("\\s+"), " ")
            .replace(Regex("\\s+([,.!?…])"), "$1")
            .trim()

    /** Trozos de hasta [max] letras; el primero corto para que empiece a hablar pronto. */
    fun chunks(s: String, max: Int = 240, minFirst: Int = 40): List<String> {
        if (s.isBlank()) return emptyList()
        val sentences = s.trim().split(sentenceEnd)
            .flatMap { splitLong(it.trim(), max) }
            .filter { it.isNotBlank() }
        val out = mutableListOf<String>()
        val cur = StringBuilder()
        for (sen in sentences) {
            if (cur.isNotEmpty()) {
                val firstDone = out.isEmpty() && cur.length >= minFirst
                val tooBig = cur.length + 1 + sen.length > max
                if (firstDone || tooBig) {
                    out += cur.toString()
                    cur.setLength(0)
                }
            }
            if (cur.isNotEmpty()) cur.append(' ')
            cur.append(sen)
        }
        if (cur.isNotEmpty()) out += cur.toString()
        // Un trozo que es solo una etiqueta no se puede decir: se pega al siguiente.
        val merged = mutableListOf<String>()
        var carry = ""
        for (c in out) {
            val text = (carry + " " + c).trim()
            if (stripTags(text).isEmpty()) carry = text else { merged += text; carry = "" }
        }
        return merged
    }

    /**
     * Cada peticion a Fish Audio es independiente, asi que cada trozo debe llevar su emocion.
     * Si un trozo no empieza con etiqueta, hereda la ultima usada.
     */
    fun withTags(chunks: List<String>, default: String = DEFAULT_TAG): List<String> {
        var current = default
        return chunks.map { c ->
            val out = if (leadingTag.containsMatchIn(c)) c else "$current $c"
            tag.findAll(c).lastOrNull()?.let { current = it.value }
            out
        }
    }

    private fun splitLong(sentence: String, max: Int): List<String> {
        if (sentence.length <= max) return listOf(sentence)
        val out = mutableListOf<String>()
        val cur = StringBuilder()
        val pieces = sentence.split(Regex("(?<=,)\\s+")).flatMap { p ->
            if (p.length <= max) listOf(p) else p.split(" ")
        }
        for (p in pieces) {
            if (cur.isNotEmpty() && cur.length + 1 + p.length > max) {
                out += cur.toString()
                cur.setLength(0)
            }
            if (cur.isNotEmpty()) cur.append(' ')
            cur.append(p)
        }
        if (cur.isNotEmpty()) out += cur.toString()
        return out
    }

    private fun removeEmoji(s: String): String {
        val sb = StringBuilder(s.length)
        var i = 0
        while (i < s.length) {
            val cp = s.codePointAt(i)
            i += Character.charCount(cp)
            val drop = cp in 0x1F000..0x1FAFF || cp in 0x2600..0x27BF || cp in 0x2B00..0x2BFF ||
                cp in 0x2190..0x21FF || cp in 0xE0020..0xE007F || cp == 0xFE0F || cp == 0x200D || cp == 0x20E3
            if (!drop) sb.appendCodePoint(cp)
        }
        return sb.toString()
    }
}
