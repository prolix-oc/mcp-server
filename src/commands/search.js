import fs from 'fs/promises';
import path from 'path';
import chalk from 'chalk';
import { getAllCodeFiles } from '../utils/file-scanner.js';

/**
 * Handles the logic for the 'search' command.
 * @param {string} directory - The base directory for the operation.
 * @param {string} query - The string to search for.
 */
export async function handleSearchCommand(directory, query) {
  if (!query) {
    console.error(chalk.red('Error: A search query must be provided.'));
    return;
  }

  console.log(chalk.blue(`Searching for "${query}" in project...`));

  const allFiles = await getAllCodeFiles(directory);
  const searchResults = [];

  for (const relativePath of allFiles) {
    try {
      const absolutePath = path.join(directory, relativePath);
      const content = await fs.readFile(absolutePath, 'utf8');
      const lines = content.split('\n');

      for (let i = 0; i < lines.length; i++) {
        if (lines[i].includes(query)) {
          searchResults.push({
            file: relativePath,
            lineNumber: i + 1,
            lineContent: lines[i].trim(),
          });
        }
      }
    } catch (error) {
      // Ignore errors from files that might be unreadable
    }
  }

  if (searchResults.length === 0) {
    console.log(chalk.yellow('No results found.'));
    return;
  }

  // For the LLM, a structured JSON output is best.
  // For the CLI user, we format it nicely.
  console.log(chalk.green.bold(`Found ${searchResults.length} result(s):`));
  searchResults.forEach(result => {
    console.log(
      chalk.cyan(result.file) +
      chalk.yellow(`:${result.lineNumber}`) +
      `\n  ${result.lineContent}\n`
    );
  });

  // In the server context, this raw JSON is what we'd return.
  // return searchResults;
}