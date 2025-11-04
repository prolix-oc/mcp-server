import fs from 'fs/promises';
import path from 'path';

/**
 * Checks if the server has write permission in a given directory.
 * @param {string} directory - The directory to check.
 * @returns {Promise<boolean>} - True if writable, false otherwise.
 */
export async function checkWritePermission(directory) {
  const testFile = path.join(directory, '.mcp_write_test');
  try {
    await fs.writeFile(testFile, 'test');
    await fs.unlink(testFile);
    return true;
  } catch (error) {
    return false;
  }
}