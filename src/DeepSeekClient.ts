import CDP from 'chrome-remote-interface';
import type { Client } from 'chrome-remote-interface';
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
      this.client = await CDP({ port: this.config.chromeDebugPort });
      console.log('Connected to Chrome DevTools successfully');

      const { browserContextId } = this.client;
      const targets = await this.client.Target.getTargets();
      let target = targets.targetInfos.find(t => t.url.startsWith(this.config.deepseekUrl));

      if (!target) {
        target = targets.targetInfos[0];
      }

      if (!target) {
        throw new Error('No targets found in Chrome');
      }

      this.targetId = target.targetId;
      await this.client.Target.activateTarget({ targetId: this.targetId });
      await this.client.Target.attachToTarget({ targetId: this.targetId, flatten: true });

      await this.client.DOM.enable();
      await this.client.Runtime.enable();
      await this.client.Input.dispatchKeyEvent({ type: 'char' });

      console.log('Connected to DeepSeek page successfully');
    } catch (error) {
      const errorMessage = error instanceof Error ? (error.stack || error.message) : String(error);
      throw new Error(
        `Failed to connect to Chrome. Please make sure you started Chrome with remote debugging enabled:

Windows: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --remote-debugging-port=${this.config.chromeDebugPort}
macOS: open -a "Google Chrome" --args --remote-debugging-port=${this.config.chromeDebugPort}
Linux: google-chrome --remote-debugging-port=${this.config.chromeDebugPort}

Then navigate to ${this.config.deepseekUrl} and log in manually.

Error: ${errorMessage}`
      );
    }
  }

  async createNewChat(): Promise<void> {
    if (!this.client) throw new Error('Not connected');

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

  async chat(message: string): Promise<{ text: string; messageCount: number }> {
    if (!this.client) throw new Error('Not connected');

    if (this.messageCount >= this.config.maxMessagesPerChat) {
      console.log(`Message count ${this.messageCount} reached limit, creating new chat`);
      await this.createNewChat();
    }

    await new Promise(resolve => setTimeout(resolve, 1000));

    let inputSelector = `(() => {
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
      console.log('Found input at (', inputX, ',', inputY, '), clicking...');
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
      const viewport = await this.getViewport();
      const y = viewport.height - 100;
      console.log('Input not found, clicking bottom at (200,', y, ')');
      await this.client.Input.dispatchMouseEvent({
        type: 'mousePressed',
        x: 200,
        y: y,
        button: 'left',
        clickCount: 1,
      });
      await this.client.Input.dispatchMouseEvent({
        type: 'mouseReleased',
        x: 200,
        y: y,
        button: 'left',
        clickCount: 1,
      });
      await new Promise(resolve => setTimeout(resolve, 300));
    }

    await new Promise(resolve => setTimeout(resolve, 200));

    // Use Base64 encoding to avoid any encoding issues
    const messageBase64 = Buffer.from(message).toString('base64');
    let setInputJs = `(() => {
      const selectors = [
        '[data-testid="chat-input"] div[contenteditable="true"]',
        '#chat-input div[contenteditable="true"]',
        'div[contenteditable="true"]',
        'textarea[placeholder*="DeepSeek"]',
        'textarea[placeholder*="发送消息"]',
        'textarea[placeholder*="问点什么"]',
        'textarea',
        '[placeholder*="问点什么"]',
        '.chat-input textarea',
        '.ProseMirror',
        '.ds-input',
        '[role="textbox"]'
      ];
      let inputEl = null;
      for (const selector of selectors) {
        const el = document.querySelector(selector);
        if (el) {
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            inputEl = el;
            break;
          }
        }
      }
      if (!inputEl) return { found: false };

      inputEl.focus();

      // Decode message from base64 - avoids any encoding issues
      const message = atob('${messageBase64}');

      if ('value' in inputEl) {
        inputEl.value = message;
      } else if ('innerHTML' in inputEl) {
        inputEl.innerHTML = '';
        const textNode = document.createTextNode(message);
        inputEl.appendChild(textNode);
      }
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      inputEl.dispatchEvent(new Event('change', { bubbles: true }));
      inputEl.dispatchEvent(new Event('compositionend', { bubbles: true }));
      return { found: true };
    })();`;

    const setInputResult = await this.evaluate<{found: boolean}>(setInputJs);
    console.log('Input set result: found=', setInputResult.found);

    if (!setInputResult.found) {
      throw new Error('Could not find chat input element on the page');
    }

    await new Promise(resolve => setTimeout(resolve, 800));

    let sendButtonFound = `(() => {
      // First try: find button near the input box
      const inputSelectors = [
        '[data-testid="chat-input"]',
        '#chat-input',
        '.chat-input',
        '.ds-input',
      ];

      let inputContainer = null;
      for (const selector of inputSelectors) {
        const el = document.querySelector(selector);
        if (el) {
          inputContainer = el;
          break;
        }
      }

      if (inputContainer) {
        // Look for send button inside or near the input container
        const nearbyButtons = inputContainer.querySelectorAll('button');
        for (const btn of Array.from(nearbyButtons)) {
          if (btn.querySelector('svg')) {
            const rect = btn.getBoundingClientRect();
            if (rect.width > 10 && rect.height > 10) {
              return { found: true, x: rect.left + rect.width/2, y: rect.top + rect.height/2 };
            }
          }
        }
        // Look in parent container
        let parent = inputContainer.parentElement;
        while (parent) {
          const buttons = parent.querySelectorAll('button');
          for (const btn of Array.from(buttons)) {
            if (btn.querySelector('svg')) {
              const rect = btn.getBoundingClientRect();
              if (rect.width > 10 && rect.height > 10) {
                return { found: true, x: rect.left + rect.width/2, y: rect.top + rect.height/2 };
              }
            }
          }
          parent = parent.parentElement;
        }
      }

      // Fallback: search all buttons, pick bottom-right most
      const allButtons = Array.from(document.querySelectorAll('button'));
      const svgButtons = allButtons.filter(btn => {
        const svg = btn.querySelector('svg');
        return !!svg;
      });

      if (svgButtons.length === 0) return { found: false };

      // Sort by: primarily bottom (higher is better = lower on screen),
      // secondarily right (higher is better = more to the right)
      svgButtons.sort((a, b) => {
        const aRect = a.getBoundingClientRect();
        const bRect = b.getBoundingClientRect();
        if (aRect.bottom !== bRect.bottom) {
          return bRect.bottom - aRect.bottom;
        }
        return bRect.right - aRect.right;
      });

      const bestBtn = svgButtons[0];
      const rect = bestBtn.getBoundingClientRect();
      return { found: true, x: rect.left + rect.width/2, y: rect.top + rect.height/2 };
    })();`;

    const sendResult = await this.evaluate(sendButtonFound);
    console.log('Send button found:', sendResult.found);

    if (sendResult.found) {
      const { x, y } = sendResult;
      console.log('Clicking send button at (', x, ',', y, ')');
      await this.client.Input.dispatchMouseEvent({
        type: 'mousePressed',
        x: x,
        y: y,
        button: 'left',
        clickCount: 1,
      });
      await this.client.Input.dispatchMouseEvent({
        type: 'mouseReleased',
        x: x,
        y: y,
        button: 'left',
        clickCount: 1,
      });
      await new Promise(resolve => setTimeout(resolve, 500));
    }

    // Always press Enter to ensure message is sent
    console.log('Pressing Enter to confirm send');
    await this.client.Input.dispatchKeyEvent({
      type: 'rawKeyDown',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
    });
    await this.client.Input.dispatchKeyEvent({
      type: 'char',
      text: '\r\n',
    });
    await this.client.Input.dispatchKeyEvent({
      type: 'keyUp',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
    });
    await new Promise(resolve => setTimeout(resolve, 500));

    console.log('Message sent, waiting for response...');

    await this.waitForCompletion();

    const responseText = await this.extractLatestResponse();
    this.messageCount++;

    console.log('Got response:', responseText.length, 'characters');

    return {
      text: responseText,
      messageCount: this.messageCount,
    };
  }

  private async getViewport(): Promise<{ width: number; height: number }> {
    const result = await this.evaluate('({ width: window.innerWidth, height: window.innerHeight })');
    return result;
  }

  private async waitForCompletion(): Promise<void> {
    const timeout = 5 * 60 * 1000;
    const startTime = Date.now();

    console.log('Waiting for generation to start (looking for stop button)...');

    let isGenerating = false;
    let checkCount = 0;
    while (Date.now() - startTime < timeout) {
      checkCount++;
      let checkGenerating = `(() => {
        const buttons = document.querySelectorAll('button');
        for (const btn of buttons) {
          const svg = btn.querySelector('svg');
          if (!svg) continue;
          // During generation, send button becomes stop button with a square icon
          if (svg.innerHTML.indexOf('square') >= 0 || svg.innerHTML.indexOf('rect') >= 0) {
            return true;
          }
          const text = (btn.textContent || '').toLowerCase();
          if (text.includes('stop') || text.includes('停止') || text.includes('生成中')) {
            return true;
          }
        }

        const hasDisabledSend = Array.from(buttons).some(btn => {
          return btn.disabled && btn.querySelector('svg');
        });
        if (hasDisabledSend) {
          return true;
        }

        const bodyText = (document.body.textContent || '').toLowerCase();
        if (bodyText.includes('generating') || bodyText.includes('正在生成')) {
          return true;
        }

        return false;
      })();`;
      isGenerating = await this.evaluate(checkGenerating);
      if (isGenerating) {
        break;
      }
      if (checkCount % 5 === 0) {
        console.log('Still waiting for generation start... checked', checkCount, 'times');
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }

    if (!isGenerating) {
      console.warn('No stop button found after sending, assuming generation already completed');
      await new Promise(resolve => setTimeout(resolve, 3000));
      return;
    }

    console.log('✅ Generation started, waiting for it to complete...');

    let lastResponseLength = 0;
    let stableCount = 0;

    while (Date.now() - startTime < timeout) {
      let checkGenerating = `(() => {
        const buttons = document.querySelectorAll('button');
        for (const btn of buttons) {
          const svg = btn.querySelector('svg');
          if (!svg) continue;
          if (svg.innerHTML.indexOf('square') >= 0 || svg.innerHTML.indexOf('rect') >= 0) {
            return true;
          }
          const text = (btn.textContent || '').toLowerCase();
          if (text.includes('stop') || text.includes('停止')) {
            return true;
          }
        }

        const hasDisabledSend = Array.from(buttons).some(btn => {
          return btn.disabled && btn.querySelector('svg');
        });
        if (hasDisabledSend) return true;

        const bodyText = (document.body.textContent || '').toLowerCase();
        return bodyText.includes('generating') || bodyText.includes('正在生成');
      })();`;
      isGenerating = await this.evaluate(checkGenerating);

      let getLength = `(() => {
        const aiMessages = Array.from(document.querySelectorAll('[data-role="assistant"], .assistant-message, .ai-message, .ds-message-assistant, [data-author="ai"]'));
        if (aiMessages.length > 0) {
          const last = aiMessages[aiMessages.length - 1];
          return (last.textContent || '').length;
        }
        const markdowns = document.querySelectorAll('.ds-markdown, .markdown');
        if (markdowns.length > 0) {
          return (markdowns[markdowns.length - 1].textContent || '').length;
        }
        return 0;
      })();`;
      const currentLength = await this.evaluate(getLength);

      if (!isGenerating) {
        if (currentLength === lastResponseLength && currentLength > 0) {
          stableCount++;
          if (stableCount >= 2) {
            console.log('✅ Generation complete, response length:', currentLength);
            await new Promise(resolve => setTimeout(resolve, 1000));
            return;
          }
        } else {
          stableCount = 0;
          lastResponseLength = currentLength;
        }
      } else {
        stableCount = 0;
        if (lastResponseLength === 0 && currentLength > 0) {
          lastResponseLength = currentLength;
        }
      }

      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    throw new Error('Timeout waiting for response generation to complete');
  }

  private async extractLatestResponse(): Promise<string> {
    let extractCode = `(() => {
      const selectors = [
        '[data-role="assistant"]',
        '.assistant-message',
        '.ai-message',
        '.message-ai',
        '[data-testid*="assistant"]',
        '.ds-conversation-item[data-author="ai"]',
        '.ds-message-assistant'
      ];

      for (const selector of selectors) {
        const aiMessages = Array.from(document.querySelectorAll(selector));
        if (aiMessages.length > 0) {
          const lastAiMessage = aiMessages[aiMessages.length - 1];
          const markdown = lastAiMessage.querySelector('.ds-markdown, .markdown, [class*="markdown"], .prose, .markdown-body');
          if (markdown) {
            const content = markdown.textContent || '';
            if (content.trim().length > 0) return content;
          }
          const content = lastAiMessage.textContent || '';
          if (content.trim().length > 0) return content;
        }
      }

      const allMarkdown = Array.from(document.querySelectorAll('.ds-markdown, .markdown, [class*="markdown"]'));
      if (allMarkdown.length > 0) {
        const last = allMarkdown[allMarkdown.length - 1];
        const content = last.textContent || '';
        if (content.trim().length > 0) return content;
      }

      const messages = Array.from(document.querySelectorAll('[class*="message"]'));
      for (let i = messages.length - 1; i >= 0; i--) {
        const content = (messages[i].textContent || '').trim();
        if (content.length > 10 && !content.includes('今天有什么可以帮到你') && !content.includes('发送消息')) {
          return content;
        }
      }

      const allElements = Array.from(document.querySelectorAll('*'));
      let lastUserIndex = -1;
      allElements.forEach((el, idx) => {
        const text = el.textContent || '';
        if (text.includes('用户') || el.matches('[data-role="user"]') || el.matches('.user-message')) {
          lastUserIndex = idx;
        }
      });
      if (lastUserIndex >= 0 && lastUserIndex < allElements.length - 1) {
        const after = allElements.slice(lastUserIndex + 1);
        for (const el of after) {
          const content = (el.textContent || '').trim();
          if (content.length > 10) return content;
        }
      }

      return '';
    })();`;
    const text = await this.evaluate(extractCode);

    return (text || '').trim();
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
      throw new Error('JavaScript evaluation error: ' + exception.description);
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
