# Orion

_The assistant: Hermes, OpenClaw or a model API directly._

> **Applies to:** Administrators

Orion is the assistant of UPC. You write to it in the chat at the bottom right and it does tasks in the portal, for example checking servers or managing apps. Under Integrations › Orion you choose what Orion works with.

![The Orion settings.](../../frontend/public/help/en/dark/classic/orion.jpg)

<sub>The Orion settings.</sub>

## Connection

- Hermes Agent: your own Hermes server. Hermes runs the tools itself. You send it the connection command once.
- OpenClaw: your OpenClaw gateway through its OpenAI compatible endpoint. Turn on gateway.http.endpoints.chatCompletions.enabled in OpenClaw for this.
- Direct API: any OpenAI compatible model API, such as OpenAI, OpenRouter, Ollama or LM Studio. UPC drives Orion itself then. The portal access key is never sent to the model API.

## Set up

1. Choose the connection. API address and model are filled in to match.
2. Enter the API key if needed.
3. Click "Test connection", then "Save".
4. Turn on "Enable Orion".
5. Below you decide what Orion may do. With "Only for me" the rights for other users go away.
