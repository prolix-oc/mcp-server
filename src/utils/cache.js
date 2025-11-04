import fs from 'fs/promises';
import path from 'path';
import chalk from 'chalk';

const CACHE_FILE_NAME = '.cached_structure.json';

/**
 * Reads the cache file from the target directory.
 * @param {string} directory - The root directory of the codebase.
 * @returns {Promise<object|null>} The parsed cache data or null if it doesn't exist.
 */
export async function getCache(directory) {
  const cachePath = path.join(directory, CACHE_FILE_NAME);
  try {
    const data = await fs.readFile(cachePath, 'utf8');
    return JSON.parse(data);
  } catch (error) {
    // It's okay if the file doesn't exist, we'll just return null.
    if (error.code === 'ENOENT') {
      return null;
    }
    // For other errors, we should probably log them.
    console.error(chalk.red(`Error reading cache file: ${error.message}`));
    throw error;
  }
}

/**
 * Saves the cache data to the .cached_structure.json file.
 * @param {string} directory - The root directory of the codebase.
 * @param {object} data - The cache object to save.
 * @returns {Promise<void>}
 */
export async function saveCache(directory, data) {
  const cachePath = path.join(directory, CACHE_FILE_NAME);
  try {
    const jsonString = JSON.stringify(data, null, 2); // Pretty-print the JSON
    await fs.writeFile(cachePath, jsonString, 'utf8');
  } catch (error) {
    console.error(chalk.red(`Error writing cache file: ${error.message}`));
    throw error;
  }
}