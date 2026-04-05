import puppeteer from 'puppeteer';
import type { Browser, Page } from 'puppeteer';
import type { Config } from './types';

export class DeepSeekClient {
  private browser: Browser | null = null;
  private page: Page | null = null;
  private messageCount: number = 0;
  private config: Config;

  constructor(config: Config) {
    this.config = config;
  }

  async connect(): Promise<void> {
    try {
      const browserWSEndpoint = `ws://127.0.0.1:${this.config.chromeDebugPort}/devtools/browser`;
      this.browser = await puppeteer.connect({
        browserWSEndpoint,
        defaultViewport: null,
      });

      const pages = await this.browser.pages();
      if (pages.length > 0) {
        this.page = pages[0];
      } else {
        this.page = await this.browser.newPage();
      }

      await this.ensureChatPage();
      console.log('Connected to Chrome successfully');
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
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

  async ensureChatPage(): Promise<void> {
    if (!this.page) {
      throw new Error('Not connected to page');
    }

    const currentUrl = this.page.url();
    if (!currentUrl.startsWith(this.config.deepseekUrl)) {
      await this.page.goto(this.config.deepseekUrl, {
        waitUntil: 'networkidle2',
      });
      // Wait for page to be interactive
      await this.page.waitForSelector('div[contenteditable="true"]', { timeout: 30000 });
    }
  }

  async createNewChat(): Promise<void> {
    if (!this.page) {
      throw new Error('Not connected to page');
    }

    // Use Ctrl+J keyboard shortcut for new chat (works on DeepSeek)
    await this.page.keyboard.down('Control');
    await this.page.keyboard.press('j');
    await this.page.keyboard.up('Control');

    // Wait for new chat input to be ready
    await this.page.waitForTimeout(1000);
    this.messageCount = 0;
    console.log('Created new chat');
  }

  async chat(message: string): Promise<{ text: string; messageCount: number }> {
    if (!this.page) {
      throw new Error('Not connected to Chrome');
    }

    // Check if we need a new chat
    if (this.messageCount >= this.config.maxMessagesPerChat) {
      console.log(`Message count ${this.messageCount} reached limit, creating new chat`);
      await this.createNewChat();
    }

    await this.ensureChatPage();

    // Wait for input to be available
    await this.page.waitForSelector('div[contenteditable="true"]', { timeout: 15000 });
    const inputHandle = await this.page.$('div[contenteditable="true"]');
    if (!inputHandle) {
      throw new Error('Could not find chat input');
    }

    // Focus input, clear existing content
    await inputHandle.click();
    await this.page.keyboard.down('Control');
    await this.page.keyboard.press('a');
    await this.page.keyboard.up('Control');
    await this.page.keyboard.press('Backspace');
    await this.page.waitForTimeout(500);

    // Type the message - split by line because Puppeteer.type has issues with long text
    const lines = message.split('\n');
    for (let i = 0; i < lines.length; i++) {
      await this.page.type('div[contenteditable="true"]', lines[i], { delay: 20 });
      if (i < lines.length - 1) {
        await this.page.keyboard.press('Enter');
      }
    }
    await this.page.waitForTimeout(500);

    // Find and click send button
    await this.page.waitForSelector('button:not(:disabled)', { timeout: 10000 });
    // The send button is usually the rightmost enabled button with an SVG icon
    const sendButton = await this.page.evaluateHandle(() => {
      const buttons = Array.from(document.querySelectorAll('button:not(:disabled)'));
      // Find the button that contains an SVG (send icon)
      return buttons.find(btn => btn.querySelector('svg') && btn.getBoundingClientRect().width > 30);
    });

    if (sendButton.asElement()) {
      await (sendButton.asElement() as puppeteer.ElementHandle).click();
    } else {
      // Fallback: press Enter to send
      await this.page.keyboard.press('Enter');
    }

    console.log('Message sent, waiting for response...');

    // Wait for response to start
    await this.page.waitForTimeout(2000);
    // Wait for generation to complete - when the stop button disappears
    await this.waitForCompletion();

    // Extract the response
    const responseText = await this.extractLatestResponse();
    this.messageCount++;

    return {
      text: responseText,
      messageCount: this.messageCount,
    };
  }

  private async waitForCompletion(): Promise<void> {
    if (!this.page) {
      throw new Error('Not connected to page');
    }

    // Wait up to 5 minutes for completion
    const timeout = 5 * 60 * 1000;
    const startTime = Date.now();

    // Check if stop button exists. When it's gone, generation is complete.
    while (Date.now() - startTime < timeout) {
      const stopButtonExists = await this.page.evaluate(() => {
        // Look for any button containing "Stop" or has stop icon
        const buttons = document.querySelectorAll('button');
        return Array.from(buttons).some(btn => {
          const text = btn.textContent?.toLowerCase() || '';
          return text.includes('stop') || text.includes('停止');
        });
      });

      if (!stopButtonExists) {
        // Generation complete
        await this.page.waitForTimeout(1000); // Final render
        return;
      }

      await this.page.waitForTimeout(1000);
    }

    throw new Error('Timeout waiting for response generation to complete');
  }

  private async extractLatestResponse(): Promise<string> {
    if (!this.page) {
      throw new Error('Not connected to page');
    }

    // Find all AI messages and get the last one
    const lastMessageText = await this.page.evaluate(() => {
      // DeepSeek messages: typically alternating user and assistant
      // Look for message containers that are not the user's messages
      // Strategy: find all elements with markdown content (ds-markdown or similar)
      const allMarkdown = Array.from(document.querySelectorAll('.ds-markdown, .markdown, [class*="markdown"]'));

      if (allMarkdown.length > 0) {
        // Last markdown block is the latest AI response
        const last = allMarkdown[allMarkdown.length - 1];
        return last.textContent || '';
      }

      // Fallback: look for all messages, get last one that's not empty
      const messages = Array.from(document.querySelectorAll('[class*="message"]'));
      for (let i = messages.length - 1; i >= 0; i--) {
        const text = messages[i].textContent?.trim();
        if (text && text.length > 0) {
          return text;
        }
      }

      return '';
    });

    return lastMessageText.trim();
  }

  async disconnect(): Promise<void> {
    if (this.browser) {
      // Don't close the browser, just disconnect since it's user's existing instance
      this.browser.disconnect();
      this.browser = null;
      this.page = null;
    }
  }

  isConnected(): boolean {
    return this.browser !== null && this.page !== null;
  }
}
