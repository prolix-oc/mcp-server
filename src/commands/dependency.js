import { exec } from 'child_process';
import chalk from 'chalk';
import path from 'path';

/**
 * Executes a shell command in the target directory and returns its output.
 * @param {string} command - The command to execute.
 * @param {string} directory - The working directory.
 * @returns {Promise<string>} - The stdout from the command.
 */
function runCommand(command, directory) {
  return new Promise((resolve, reject) => {
    exec(command, { cwd: directory }, (error, stdout, stderr) => {
      if (error) {
        console.error(chalk.red(`Execution error: ${stderr}`));
        reject(new Error(stderr));
        return;
      }
      resolve(stdout);
    });
  });
}

/**
 * Handles adding a new dependency.
 * @param {string} directory - The project directory.
 * @param {string} packageName - The name of the package to install.
 * @param {boolean} isDev - Whether to install as a dev dependency.
 */
export async function handleAddDependency(directory, packageName, isDev) {
  if (!packageName) {
    console.error(chalk.red('Error: Package name must be provided.'));
    return;
  }

  const flag = isDev ? '--save-dev' : '--save';
  const command = `npm install ${packageName} ${flag}`;

  console.log(chalk.blue(`Running: ${command}...`));

  try {
    const output = await runCommand(command, directory);
    console.log(chalk.green(`Successfully added dependency: ${packageName}`));
    console.log(output); // Show npm's output
  } catch (error) {
    console.error(chalk.red(`Failed to add dependency: ${packageName}.`));
  }
}

/**
 * Handles removing a dependency.
 * @param {string} directory - The project directory.
 * @param {string} packageName - The name of the package to remove.
 */
export async function handleRemoveDependency(directory, packageName) {
  if (!packageName) {
    console.error(chalk.red('Error: Package name must be provided.'));
    return;
  }

  const command = `npm uninstall ${packageName}`;
  console.log(chalk.blue(`Running: ${command}...`));

  try {
    const output = await runCommand(command, directory);
    console.log(chalk.green(`Successfully removed dependency: ${packageName}`));
    console.log(output); // Show npm's output
  } catch (error) {
    console.error(chalk.red(`Failed to remove dependency: ${packageName}.`));
  }
}