package com.gaby.rika

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BrainTest {

    @Test fun armaLaPeticion() {
        val req = Brain.buildRequest("sys", listOf("user" to "hola", "model" to "[happy] ¡Hola!"), "¿qué hora es?", thinking = true, search = true)
        val contents = req.getJSONArray("contents")
        assertEquals(3, contents.length())
        assertEquals("model", contents.getJSONObject(1).getString("role"))
        assertEquals("¿qué hora es?", contents.getJSONObject(2).getJSONArray("parts").getJSONObject(0).getString("text"))
        assertEquals("sys", req.getJSONObject("systemInstruction").getJSONArray("parts").getJSONObject(0).getString("text"))
        assertEquals("MINIMAL", req.getJSONObject("generationConfig").getJSONObject("thinkingConfig").getString("thinkingLevel"))
        assertTrue(req.getJSONArray("tools").getJSONObject(0).has("google_search"))

        val simple = Brain.buildRequest("sys", emptyList(), "hola", thinking = false, search = false)
        assertFalse(simple.has("tools"))
        assertFalse(simple.getJSONObject("generationConfig").has("thinkingConfig"))
    }

    @Test fun leeLaRespuesta() {
        val body = """{"candidates":[{"content":{"role":"model","parts":[
            {"text":"pensando...","thought":true},{"text":"[happy] ¡Son las "},{"text":"5:10!"}]},"finishReason":"STOP"}]}"""
        assertEquals("[happy] ¡Son las 5:10!", Brain.parseText(body))
        assertNull(Brain.parseText("""{"candidates":[]}"""))
        assertNull(Brain.parseText("no es json"))
        assertTrue(Brain.isBlocked("""{"promptFeedback":{"blockReason":"SAFETY"}}"""))
        assertEquals("API key not valid.", Brain.errorMessage("""{"error":{"code":400,"message":"API key not valid.","status":"INVALID_ARGUMENT"}}"""))
    }

    @Test fun promptIncluyeDatosDelCelular() {
        val p = Brain.systemPrompt("- Hora: 5:10 p. m.")
        assertTrue(p.contains("Rika"))
        assertTrue(p.endsWith("- Hora: 5:10 p. m."))
        JSONObject().put("x", p) // se puede mandar en JSON
    }
}
