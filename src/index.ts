import 'dotenv/config';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { DeepSeekClient } from './DeepSeekClient';
import type { Config, ChatRequest, ChatResponse } from './types';

// Load configuration from environment
function loadConfig(): Config {
  return {
    chromeDebugPort: parseInt(process.env.CHROME_DEBUG_PORT || '9222', 10),
    deepseekUrl: process.env.DEEPSEEK_URL || 'https://chat.deepseek.com/',
    maxMessagesPerChat: parseInt(process.env.MAX_MESSAGES_PER_CHAT || '10', 10),
    serverPort: parseInt(process.env.SERVER_PORT || '3000', 10),
  };
}

const config = loadConfig();
const app = new Hono();
const client = new DeepSeekClient(config);

// Enable CORS for all origins
app.use('/*', cors());

// Health check endpoint
app.get('/health', (c) => {
  return c.json({
    status: 'ok',
    connected: client.isConnected(),
    config: {
      chromeDebugPort: config.chromeDebugPort,
      maxMessagesPerChat: config.maxMessagesPerChat,
      serverPort: config.serverPort,
    },
  });
});

// Chat endpoint
app.post('/v1/chat', async (c) => {
  try {
    if (!client.isConnected()) {
      console.log('Connecting to Chrome...');
      await client.connect();
    }

    const body = await c.req.json() as ChatRequest;

    if (!body.message || typeof body.message !== 'string' || body.message.trim().length === 0) {
      return c.json({
        success: false,
        error: 'message is required and must be a non-empty string',
        messageCount: 0,
      } satisfies ChatResponse, 400);
    }

    console.log(`Received chat request: "${body.message.slice(0, 50)}${body.message.length > 50 ? '...' : ''}"`);

    const result = await client.chat(body.message);

    console.log(`Response received (${result.text.length} chars), message count: ${result.messageCount}`);

    return c.json({
      success: true,
      text: result.text,
      messageCount: result.messageCount,
    } satisfies ChatResponse);
  } catch (error) {
    console.error('Chat error:', error);
    const errorMessage = error instanceof Error ? (error.stack || error.message) : String(error);
    return c.json({
      success: false,
      error: errorMessage,
      messageCount: 0,
    } satisfies ChatResponse, 500);
  }
});

// Compatible endpoint for OpenAI-like API (makes it easier for clients to use)
app.post('/v1/chat/completions', async (c) => {
  try {
    if (!client.isConnected()) {
      console.log('Connecting to Chrome...');
      await client.connect();
    }

    const body = await c.req.json();
    // Extract last message from OpenAI format
    let message = '';
    if (Array.isArray(body.messages) && body.messages.length > 0) {
      const lastMessage = body.messages[body.messages.length - 1];
      message = typeof lastMessage.content === 'string' ? lastMessage.content : '';
    } else if (typeof body.prompt === 'string') {
      message = body.prompt;
    }

    if (!message || message.trim().length === 0) {
      return c.json({
        error: { message: 'No valid message found in request' },
      }, 400);
    }

    const result = await client.chat(message);

    // Return in OpenAI-compatible format
    return c.json({
      id: `baipiao-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: 'deepseek-web',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: result.text,
          },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
      },
    });
  } catch (error) {
    console.error('Completion error:', error);
    return c.json({
      error: { message: error instanceof Error ? error.message : String(error) },
    }, 500);
  }
});

// Anthropic-compatible /v1/messages endpoint for Claude Code CLI
// Format: https://docs.anthropic.com/claude/reference/messages_post
app.post('/v1/messages', async (c) => {
  try {
    if (!client.isConnected()) {
      console.log('Connecting to Chrome...');
      await client.connect();
    }

    const body = await c.req.json();
    // Extract last message from Anthropic format
    let message = '';
    if (Array.isArray(body.messages) && body.messages.length > 0) {
      const lastMessage = body.messages[body.messages.length - 1];
      if (Array.isArray(lastMessage.content)) {
        // Multimodal format, extract text blocks
        message = lastMessage.content
          .filter((block: any) => block.type === 'text')
          .map((block: any) => block.text)
          .join('\n');
      } else {
        message = typeof lastMessage.content === 'string' ? lastMessage.content : '';
      }
    }

    if (!message || message.trim().length === 0) {
      return c.json({
        error: { message: 'No valid message found in request' },
      }, 400);
    }

    const result = await client.chat(message);

    // Return in Anthropic-compatible format
    return c.json({
      id: `baipiao-${Date.now()}`,
      type: 'message',
      role: 'assistant',
      content: [
        {
          type: 'text',
          text: result.text,
        },
      ],
      model: body.model || 'deepseek-chat',
      stop_reason: 'end_turn',
      usage: {
        input_tokens: 0,
        output_tokens: 0,
      },
    });
  } catch (error) {
    console.error('Messages error:', error);
    return c.json({
      error: { message: error instanceof Error ? error.message : String(error) },
    }, 500);
  }
});

// Start server
const port = config.serverPort;
console.log(`Starting baipiao server on http://localhost:${port}`);
console.log('Endpoints:');
console.log(`  GET  http://localhost:${port}/health - Health check`);
console.log(`  POST http://localhost:${port}/v1/chat - Simple chat endpoint`);
console.log(`  POST http://localhost:${port}/v1/chat/completions - OpenAI-compatible endpoint`);

Bun.serve({
  fetch: app.fetch,
  port,
});

// Handle shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down...');
  client.disconnect();
  process.exit(0);
});
