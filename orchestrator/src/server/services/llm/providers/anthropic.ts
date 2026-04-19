import { joinUrl } from "../utils/http";
import { getNestedValue } from "../utils/object";
import { createProviderStrategy } from "./factory";

export const anthropicStrategy = createProviderStrategy({
  provider: "anthropic",
  defaultBaseUrl: "https://api.anthropic.com",
  requiresApiKey: true,
  modes: ["json_schema", "text"],
  validationPaths: ["/v1/models"],
  buildRequest: ({ mode, baseUrl, apiKey, model, messages, jsonSchema }) => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
    };
    if (apiKey) {
      headers["x-api-key"] = apiKey;
    }

    const body: Record<string, unknown> = {
      model,
      max_tokens: 4096,
      messages,
    };

    if (mode === "json_schema") {
      body.tools = [
        {
          name: jsonSchema.name,
          description: "Respond with structured JSON matching this schema.",
          input_schema: jsonSchema.schema,
        },
      ];
      body.tool_choice = { type: "tool", name: jsonSchema.name };
    }

    return {
      url: joinUrl(baseUrl, "/v1/messages"),
      headers,
      body,
    };
  },
  extractText: (response) => {
    const content = getNestedValue(response, ["content"]);
    if (!Array.isArray(content)) return null;

    for (const block of content) {
      // tool_use block (json_schema mode)
      if (getNestedValue(block, ["type"]) === "tool_use") {
        const input = getNestedValue(block, ["input"]);
        if (input !== null && input !== undefined) {
          return typeof input === "string" ? input : JSON.stringify(input);
        }
      }
      // text block (text mode)
      if (getNestedValue(block, ["type"]) === "text") {
        const text = getNestedValue(block, ["text"]);
        if (typeof text === "string") return text;
      }
    }
    return null;
  },
  getValidationUrls: ({ baseUrl, apiKey }) => {
    // Anthropic /v1/models requires auth; build URL with header check handled by service
    return [joinUrl(baseUrl, "/v1/models")];
  },
});
