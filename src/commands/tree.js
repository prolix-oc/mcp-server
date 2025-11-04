import { getCache } from '../utils/cache.js';
import chalk from 'chalk';

/**
 * Handles the logic for the 'tree' command.
 * @param {string} directory - The directory to operate on.
 */
export async function handleTreeCommand(directory) {
  console.log(chalk.blue(`Checking for cached structure in: ${directory}\n`));

  const cache = await getCache(directory);

  if (!cache || !cache.files || cache.files.length === 0) {
    console.log(
      chalk.yellow('Cache not found or is empty.') +
      chalk.cyan('\nRun the `recache` command to build it for the first time.')
    );
    return;
  }

  // If the cache exists, format it into Markdown
  console.log(chalk.green.bold('# Code Directory\n'));

  for (const file of cache.files) {
    // Using chalk to make the output nicer in the terminal
    console.log(chalk.white.bold(`### \`${file.path}\``));
    if (file.summary) {
      console.log(`- **Summary:** ${file.summary}`);
    }
    if (file.responsibilities) {
      console.log(`- **Responsibilities:** ${file.responsibilities}`);
    }
    console.log(''); // Add a newline for spacing
  }
}