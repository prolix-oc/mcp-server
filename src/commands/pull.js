import fs from 'fs/promises';
import path from 'path';
import chalk from 'chalk';

/**
 * Handles the logic for the 'pull' command.
 * @param {string} directory - The base directory for the operation.
 * @param {string[]} relativePaths - An array of relative file paths to pull.
 */
export async function handlePullCommand(directory, relativePaths) {
  if (!relativePaths || relativePaths.length === 0) {
    console.error(chalk.red('Error: You must specify at least one file to pull.'));
    return;
  }

  const allContents = [];

  for (const relativePath of relativePaths) {
    const absolutePath = path.join(directory, relativePath);
    try {
      const content = await fs.readFile(absolutePath, 'utf8');
      // Format the output for each file as requested
      const formattedContent = `## Contents of ${relativePath}:\n\n${content}`;
      allContents.push(formattedContent);
    } catch (error) {
      if (error.code === 'ENOENT') {
        console.error(chalk.red(`Error: File not found at ${absolutePath}`));
      } else {
        console.error(chalk.red(`Error reading file ${relativePath}: ${error.message}`));
      }
      // Stop processing if any file fails
      return;
    }
  }

  // Output all concatenated contents to stdout
  console.log(allContents.join('\n\n---\n\n'));
}