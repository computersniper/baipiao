import CDP from 'chrome-remote-interface';
import type { Client } from 'chrome-remote-interface';
import type {  } from 'chrome-remote-interface';
import type { Config } from './types';

export class DeepSeekClient {
  private client: Client | null = null;
  private messageCount = 0;
  private config: Config;
  private targetId: CDP.Target.TargetID | null = null;

  constructor(config: Config) {
    this.config = config;
  }

  async connect(): Promise<void> {
    try {
      // Connect to Chrome DevTools
      this.client = await CDP({ port: this.config.chromeDebugPort });
      console.log('Connected to Chrome DevTools successfully');

      // Get the first target that matches DeepSeek URL
      const { browserContextId } = this.client;
      const targets = await this.client.Target.getTargets();
      let target = targets.targetInfos.find(t => t.url.startsWith(this.config.deepseekUrl));

      if (!target) {
        // If no DeepSeek target found, use the first available
        target = targets.targetInfos[0];
      }

      if (!target) {
        throw new Error('No targets found in Chrome');
      }

      this.targetId = target.targetId;
      await this.client.Target.activateTarget({ targetId: this.targetId });
      await this.client.Target.attachToTarget({ targetId: this.targetId, flatten: true });

      // Enable DOM and runtime
      await this.client.DOM.enable();
      await this.client.Runtime.enable();
      await this.client.Input.dispatchKeyEvent({ type: 'char' });

      console.log('Connected to DeepSeek page successfully');
    } catch (error) {
      const errorMessage = error instanceof Error ? (error.stack || error.message) : String(error);
      throw new Error(
        `Failed to connect to Chrome. Please make sure you started Chrome with remote debugging enabled:\n\n` +
        `Windows: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --remote-debugging-port=${this.config.chromeDebugPort}\n` +
        `macOS: open -a "Google Chrome" --args --remote-debugging-port=${this.config.chromeDebugPort}\n` +
        `Linux: google-chrome --remote-debugging-port=${this.config.chromeDebugPort}\n\n` +
        `Then navigate to ${this.config.deepseekUrl} and log in manually.\n\n` +
        `Error: ${errorMessage}`
      );
    }
  }

  async createNewChat(): Promise<void> {
    if (!this.client) throw new Error('Not connected');

    // Use Ctrl+J shortcut for new chat
    await this.sendKeyboardShortcut();
    await new Promise(resolve => setTimeout(resolve, 1000));
    this.messageCount = 0;
    console.log('Created new chat');
  }

  private async sendKeyboardShortcut(): Promise<void> {
    if (!this.client) throw new Error('Not connected');

    await this.client.Input.dispatchKeyEvent({
      type: 'rawKeyDown',
      key: 'Control',
      code: 'ControlLeft',
    });
    await this.client.Input.dispatchKeyEvent({
      type: 'char',
      text: 'j',
    });
    await this.client.Input.dispatchKeyEvent({
      type: 'keyUp',
      key: 'Control',
      code: 'ControlLeft',
    });
  }

  async chat(message: string): Promise<{ text: string; reasoning_content?: string; messageCount: number }> {
    if (!this.client) throw new Error('Not connected');

    if (this.messageCount >= this.config.maxMessagesPerChat) {
      console.log(`Message count ${this.messageCount} reached limit, creating new chat`);
      await this.createNewChat();
    }

    // Wait for page to be ready
    await new Promise(resolve => setTimeout(resolve, 1000));

    // Find the input element
    const inputSelector = `(() => {
      const selectors = [
        '#chat-input div[contenteditable="true"]',
        'div[contenteditable="true"]',
        'textarea[placeholder*="DeepSeek"]',
        'textarea[placeholder*="发送消息"]',
        'textarea',
        '[placeholder*="问点什么"]',
        '.chat-input textarea',
        '.ProseMirror'
      ];
      for (const selector of selectors) {
        const el = document.querySelector(selector);
        if (el) {
          const rect = el.getBoundingClientRect();
          return { found: true, x: rect.left + rect.width/2, y: rect.top + rect.height/2 };
        }
      }
      return { found: false };
    })();`;

    const result = await this.evaluate(inputSelector);
    let inputX: number | null = null;
    let inputY: number | null = null;

    if (result.found) {
      inputX = result.x;
      inputY = result.y;
      // Click the input
      await this.client.Input.dispatchMouseEvent({
        type: 'mousePressed',
        x: inputX,
        y: inputY,
        button: 'left',
        clickCount: 1,
      });
      await this.client.Input.dispatchMouseEvent({
        type: 'mouseReleased',
        x: inputX,
        y: inputY,
        button: 'left',
        clickCount: 1,
      });
      await new Promise(resolve => setTimeout(resolve, 300));
    } else {
      // Click bottom area if no input found
      const viewport = await this.getViewport();
      const y = viewport.height - 100;
      await this.client.Input.dispatchMouseEvent({
        type: 'mousePressed',
        x: 200,
        y,
        button: 'left',
        clickCount: 1,
      });
      await this.client.Input.dispatchMouseEvent({
        type: 'mouseReleased',
        x: 200,
        y,
        button: 'left',
        clickCount: 1,
      });
      await new Promise(resolve => setTimeout(resolve, 300));
    }

    // Select all existing text and delete
    await this.client.Input.dispatchKeyEvent({
      type: 'rawKeyDown',
      key: 'Control',
      code: 'ControlLeft',
    });
    await this.client.Input.dispatchKeyEvent({
      type: 'char',
      text: 'a',
    });
    await this.client.Input.dispatchKeyEvent({
      type: 'keyUp',
      key: 'Control',
      code: 'ControlLeft',
    });
    await this.client.Input.dispatchKeyEvent({
      type: 'rawKeyDown',
      key: 'Backspace',
      code: 'Backspace',
    });
    await this.client.Input.dispatchKeyEvent({
      type: 'keyUp',
      key: 'Backspace',
      code: 'Backspace',
    });
    await new Promise(resolve => setTimeout(resolve, 500));

    // Type the message
    const lines = message.split('\n');
    for (const line of lines) {
      for (const char of line) {
        await this.client.Input.dispatchKeyEvent({
          type: 'char',
          text: char,
        });
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      if (lines.length > 1) {
        await this.client.Input.dispatchKeyEvent({
          type: 'rawKeyDown',
          key: 'Enter',
          code: 'Enter',
        });
        await this.client.Input.dispatchKeyEvent({
          type: 'keyUp',
          key: 'Enter',
          code: 'Enter',
        });
      }
    }
    await new Promise(resolve => setTimeout(resolve, 500));

    // Click send button
    const sendButtonFound = await this.evaluate(`(() => {
      const buttons = Array.from(document.querySelectorAll('button:not(:disabled)'));
      const btn = buttons.find(btn => btn.querySelector('svg') && btn.getBoundingClientRect().width > 30);
      if (!btn) return { found: false };
      const rect = btn.getBoundingClientRect();
      return { found: true, x: rect.left + rect.width/2, y: rect.top + rect.height/2 };
    })();`);

    if (sendButtonFound.found) {
      const { x, y } = sendButtonFound;
      await this.client.Input.dispatchMouseEvent({
        type: 'mousePressed',
        x,
        y,
        button: 'left',
        clickCount: 1,
      });
      await this.client.Input.dispatchMouseEvent({
        type: 'mouseReleased',
        x,
        y,
        button: 'left',
        clickCount: 1,
      });
    } else {
      // Press Enter if no button found
      await this.client.Input.dispatchKeyEvent({
        type: 'rawKeyDown',
        key: 'Enter',
        code: 'Enter',
      });
      await this.client.Input.dispatchKeyEvent({
        type: 'keyUp',
        key: 'Enter',
        code: 'Enter',
      });
    }

    console.log('Message sent, waiting for response...');

    // Wait for generation to complete
    await this.waitForCompletion();

    // Extract the response
    const { text: responseText, reasoning_content: reasoningContent } = await this.extractLatestResponse();
    this.messageCount++;

    return {
      text: responseText,
      reasoning_content: reasoningContent,
      messageCount: this.messageCount,
    };
  }

  private async getViewport(): Promise<{ width: number; height: number }> {
    // Get viewport size from the page
    const result = await this.evaluate(`
      ({ width: window.innerWidth, height: window.innerHeight });
    `);
    return result;
  }

  private async waitForCompletion(): Promise<void> {
    const timeout = 5 * 60 * 1000;
    const startTime = Date.now();

    await new Promise(resolve => setTimeout(resolve, 2000));

    while (Date.now() - startTime < timeout) {
      const isGenerating = await this.evaluate(`(() => {
        const buttons = document.querySelectorAll('button');
        const hasStopButton = Array.from(buttons).some(btn => {
          const text = (btn.textContent || '').toLowerCase();
          return text.includes('stop') || text.includes('停止') || text.includes('生成');
        });
        if (hasStopButton) return true;
        const generating = (document.body.textContent || '').toLowerCase();
        return generating.includes('generating') || generating.includes('正在生成');
      })();`);

      if (!isGenerating) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        return;
      }

      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    throw new Error('Timeout waiting for response generation to complete');
  }

  private async extractLatestResponse(): Promise<{ text: string; reasoning_content?: string }> {
    const result = await this.evaluate<{ text: string; reasoning_content?: string }>(`(() => {
      const extractText = (el) => {
        if (!el) return '';
        // Clone the node to manipulate without affecting DOM
        const clone = el.cloneNode(true);
        // Remove reasoning/thinking parts if any
        const reasoningBlocks = clone.querySelectorAll('.ds-markdown--reasoning, [class*="reasoning"], details, summary');
        reasoningBlocks.forEach(node => node.remove());
        return clone.textContent || '';
      };

      const extractReasoning = (el) => {
        if (!el) return undefined;
        // DeepSeek typically puts thinking process in a specific block or details tag
        const reasoningBlocks = el.querySelectorAll('.ds-markdown--reasoning, [class*="reasoning"], .ds-markdown-reasoning');
        if (reasoningBlocks.length > 0) {
          return Array.from(reasoningBlocks).map(node => node.textContent).join('\\n').trim();
        }
        
        // Sometimes it's in a details tag
        const details = el.querySelector('details');
        if (details) {
          return details.textContent.trim();
        }
        
        // DeepSeek specific DOM class structure often uses specific classes for the reasoning text
        const reasoningText = el.querySelector('.ds-markdown.ds-markdown--reasoning, div:not([class]) > div > .ds-markdown');
        if (reasoningText && reasoningText.textContent !== extractText(el)) {
           return reasoningText.textContent.trim();
        }
        
        return undefined;
      };

      const aiMessages = Array.from(document.querySelectorAll('[data-role="assistant"], .assistant-message, .ai-message'));
      if (aiMessages.length > 0) {
        const lastAiMessage = aiMessages[aiMessages.length - 1];
        const markdown = lastAiMessage.querySelector('.ds-markdown, .markdown, [class*="markdown"], .prose');
        const container = markdown || lastAiMessage;
        
        return {
          text: extractText(container),
          reasoning_content: extractReasoning(lastAiMessage)
        };
      }

      const allMarkdown = Array.from(document.querySelectorAll('.ds-markdown, .markdown, [class*="markdown"]'));
      if (allMarkdown.length > 0) {
        const last = allMarkdown[allMarkdown.length - 1];
        return {
          text: extractText(last),
          reasoning_content: extractReasoning(last.parentElement)
        };
      }

      const messages = Array.from(document.querySelectorAll('[class*="message"]'));
      for (let i = messages.length - 1; i >= 0; i--) {
        const text = (messages[i].textContent || '').trim();
        if (text && text.length > 0 && !text.includes('今天有什么可以帮到你')) {
          return { text: text };
        }
      }

      return { text: '' };
    })();`);

    return {
      text: (result.text || '').trim(),
      reasoning_content: result.reasoning_content ? result.reasoning_content.trim() : undefined
    };
  }

  private async evaluate<T>(expression: string): Promise<T> {
    if (!this.client) throw new Error('Not connected');
    const result = await this.client.Runtime.evaluate({
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      const exception = result.exceptionDetails.exception;
      throw new Error(`JavaScript evaluation error: ${exception.description}`);
    }
    return result.result.value as T;
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      this.client.close();
      this.client = null;
      this.targetId = null;
    }
  }

  isConnected(): boolean {
    return this.client !== null;
  }
}
