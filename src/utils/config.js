import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import chalk from 'chalk';

const CONFIG_DIR = path.join(os.homedir(), '.prolix-mcp');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

// --- MODIFIED: Updated default configuration structure ---
const defaultConfig = {
  llm: {
    apiKey: 'YOUR_API_KEY_HERE',
    model: 'gpt-4-turbo',
    // Replaced 'provider' with 'endpoint' for flexibility
    endpoint: 'https://api.openai.com/v1',
    // Added maxTokens for response length control
    maxTokens: 150,
  },
};

/**
 * Ensures the configuration file and directory exist.
 * If not, it creates them with default values.
 */
async function ensureConfigExists() {
  try {
    await fs.access(CONFIG_FILE);
  } catch {
    console.log(chalk.yellow('Configuration file not found. Creating a default one...'));
    await fs.mkdir(CONFIG_DIR, { recursive: true });
    await fs.writeFile(CONFIG_FILE, JSON.stringify(defaultConfig, null, 2), 'utf8');
    console.log(chalk.green(`Default config created at: ${CONFIG_FILE}`));
    console.log(chalk.cyan('Please edit this file to add your API key and verify the endpoint.'));
  }
}

/**
 * Loads the configuration from the user's home directory.
 * @returns {Promise<object>} The loaded configuration object.
 */
export async function getConfig() {
  await ensureConfigExists();
  const configData = await fs.readFile(CONFIG_FILE, 'utf8');
  return JSON.parse(configData);
}