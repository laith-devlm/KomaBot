import { describe, expect, it } from "vitest";

import { initialGreeting, setupRequestLine } from "./initial-greeting.ts";

describe("the line after Set me up", () => {
  it("is written in the app's language, by region, with English for any other", () => {
    expect(setupRequestLine("en")).toBe(
      "Describe the task you have in mind, and I’ll begin setting myself up to help.",
    );
    expect(setupRequestLine("es-MX")).toBe("Describe la tarea que tienes en mente y empezaré a prepararme para ayudarte.");
    expect(setupRequestLine("pt-BR")).toBe("Descreva a tarefa que você tem em mente e começarei a me preparar para ajudar.");
    expect(setupRequestLine("ar-JO")).toBe("صف المهمة التي تفكر فيها، وسأبدأ بإعداد نفسي لمساعدتك فيها.");
    expect(setupRequestLine("fr")).toBe(setupRequestLine("en"));
    expect(setupRequestLine(undefined)).toBe(setupRequestLine("en"));
  });

  it("uses the same greeting for bots with and without setup offers", async () => {
    const { initialGreetingMessage } = await import("./initial-greeting.ts");
    expect(initialGreetingMessage("Ava", "en", true).text).toBe("Hello, I’m Ava. What can we work on together?");
    expect(initialGreetingMessage("Ava", "en", false).text).toBe("Hello, I’m Ava. What can we work on together?");
  });
});

describe("a new bot's greeting", () => {
  it("uses the English and Arabic greetings, preserving the person's name", () => {
    expect(initialGreeting("Pika", "en")).toBe("Hello, I’m Pika. What can we work on together?");
    expect(initialGreeting("Pika", "en", "Ada")).toBe("Hello Ada, I’m Pika. What can we work on together?");
    expect(initialGreeting("Pika", "ar")).toBe("أهلًا، أنا Pika. ما الذي يمكننا العمل عليه معًا؟");
    expect(initialGreeting("Pika", "ar-JO", "Ada")).toBe("أهلًا Ada، أنا Pika. ما الذي يمكننا العمل عليه معًا؟");
    expect(initialGreeting("Pika", "nl")).toBe(initialGreeting("Pika", "en"));
  });
  it("names the person by their first name, in the app's language", () => {
    expect(initialGreeting("Scout", "en", "Jordan Example")).toBe("Hello Jordan, I’m Scout. What can we work on together?");
    expect(initialGreeting("Scout", "es-MX", "  Ana  María ")).toBe("Hola Ana, soy Scout. ¿En qué podemos trabajar juntos?");
    expect(initialGreeting("Scout", "pt-BR", "João")).toBe("Olá João, sou Scout. Em que podemos trabalhar juntos?");
    expect(initialGreeting("Scout", "zh-TW", "王小明")).toBe("你好 王小明，我是 Scout。我們可以一起做些什麼？");
    expect(initialGreeting("Scout", "zh-Hant")).toBe("你好，我是 Scout。我們可以一起做些什麼？");
  });

  it("names no one when the person has not given a name", () => {
    for (const person of [undefined, "", "   "]) {
      expect(initialGreeting("Scout", "en", person)).toBe("Hello, I’m Scout. What can we work on together?");
    }
  });
});
