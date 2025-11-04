// This artifact copies the version-manager utility content for file creation
// The content will be saved as src/utils/version-manager.js

import fs from 'fs/promises';
import path from 'path';
import chalk from 'chalk';
import crypto from 'crypto';

const VERSION_DIR = '.version';
const METADATA_FILE = 'metadata.json';
const MAX_VERSIONS = 50; // Maximum versions to keep per file

/**
 * Enhanced version management utility for tracking file changes
 * Stores versioned files in .version directory with metadata
 */

/**
 * Get the version directory path for a project
 * @param {string} projectRoot - Project root directory
 * @returns {string} Version directory path
 */
const getVersionDir = (projectRoot) => {
  return path.join(projectRoot, VERSION_DIR);
};

/**
 * Get the version subdirectory for a specific file
 * @param {string} projectRoot - Project root directory
 * @param {string} relativePath - Relative path of the file
 * @returns {string} Version subdirectory path
 */
const getFileVersionDir = (projectRoot, relativePath) => {
  const versionDir = getVersionDir(projectRoot);
  // Create a safe directory name from the file path
  const safePath = relativePath.replace(/[^\w\-_./]/g, '_');
  return path.join(versionDir, safePath);
};

/**
 * Generate a hash for content to detect changes
 * @param {string} content - File content
 * @returns {string} SHA-256 hash
 */
const generateContentHash = (content) => {
  return crypto.createHash('sha256').update(content).digest('hex').substring(0, 16);
};

/**
 * Load metadata for a file's versions
 * @param {string} fileVersionDir - File version directory
 * @returns {Promise<object>} Metadata object
 */
const loadMetadata = async (fileVersionDir) => {
  const metadataPath = path.join(fileVersionDir, METADATA_FILE);
  
  try {
    const data = await fs.readFile(metadataPath, 'utf8');
    return JSON.parse(data);
  } catch (error) {
    // No metadata file exists yet
    return {
      versions: [],
      currentVersion: 0,
      totalVersions: 0
    };
  }
};

/**
 * Save metadata for a file's versions
 * @param {string} fileVersionDir - File version directory
 * @param {object} metadata - Metadata object
 */
const saveMetadata = async (fileVersionDir, metadata) => {
  const metadataPath = path.join(fileVersionDir, METADATA_FILE);
  await fs.mkdir(fileVersionDir, { recursive: true });
  await fs.writeFile(metadataPath, JSON.stringify(metadata, null, 2), 'utf8');
};

/**
 * Create a version entry
 * @param {string} projectRoot - Project root directory
 * @param {string} relativePath - Relative path of the file
 * @param {string} content - File content to version
 * @param {string} operation - Operation type (push, edit, manual)
 * @param {object} options - Additional options
 * @returns {Promise<object>} Version information
 */
export const createVersion = async (projectRoot, relativePath, content, operation = 'push', options = {}) => {
  try {
    const fileVersionDir = getFileVersionDir(projectRoot, relativePath);
    const metadata = await loadMetadata(fileVersionDir);
    
    // Generate content hash to detect if content actually changed
    const contentHash = generateContentHash(content);
    
    // Check if content is the same as the last version
    if (metadata.versions.length > 0) {
      const lastVersion = metadata.versions[metadata.versions.length - 1];
      if (lastVersion.hash === contentHash && !options.forceVersion) {
        console.log(chalk.gray(`   No changes detected, skipping version creation`));
        return {
          skipped: true,
          reason: 'No content changes',
          currentVersion: metadata.currentVersion
        };
      }
    }
    
    // Create new version
    const newVersionNumber = metadata.currentVersion + 1;
    const timestamp = new Date().toISOString();
    const versionFileName = `v${newVersionNumber.toString().padStart(3, '0')}.backup`;
    const versionFilePath = path.join(fileVersionDir, versionFileName);
    
    // Ensure version directory exists
    await fs.mkdir(fileVersionDir, { recursive: true });
    
    // Write version file
    await fs.writeFile(versionFilePath, content, 'utf8');
    
    // Create version entry
    const versionEntry = {
      version: newVersionNumber,
      timestamp,
      hash: contentHash,
      size: Buffer.byteLength(content, 'utf8'),
      operation,
      file: versionFileName,
      author: options.author || 'system',
      message: options.message || `${operation} operation`,
      relativePath
    };
    
    // Update metadata
    metadata.versions.push(versionEntry);
    metadata.currentVersion = newVersionNumber;
    metadata.totalVersions = metadata.versions.length;
    
    // Clean up old versions if we exceed the limit
    if (metadata.versions.length > MAX_VERSIONS) {
      const versionsToRemove = metadata.versions.splice(0, metadata.versions.length - MAX_VERSIONS);
      
      for (const oldVersion of versionsToRemove) {
        const oldVersionPath = path.join(fileVersionDir, oldVersion.file);
        try {
          await fs.unlink(oldVersionPath);
          console.log(chalk.gray(`   Cleaned up old version: ${oldVersion.file}`));
        } catch (error) {
          console.warn(chalk.yellow(`   Warning: Could not remove old version ${oldVersion.file}`));
        }
      }
    }
    
    // Save updated metadata
    await saveMetadata(fileVersionDir, metadata);
    
    console.log(chalk.green(`   ✓ Version ${newVersionNumber} created for ${relativePath}`));
    console.log(chalk.gray(`     Hash: ${contentHash}, Size: ${Math.round(versionEntry.size / 1024 * 100) / 100}KB`));
    
    return {
      success: true,
      version: newVersionNumber,
      hash: contentHash,
      size: versionEntry.size,
      timestamp,
      operation,
      totalVersions: metadata.totalVersions
    };
    
  } catch (error) {
    console.error(chalk.red(`   ✗ Version creation failed: ${error.message}`));
    throw error;
  }
};

/**
 * List all versions for a file
 * @param {string} projectRoot - Project root directory
 * @param {string} relativePath - Relative path of the file
 * @returns {Promise<object>} Version list and metadata
 */
export const listVersions = async (projectRoot, relativePath) => {
  try {
    const fileVersionDir = getFileVersionDir(projectRoot, relativePath);
    const metadata = await loadMetadata(fileVersionDir);
    
    if (metadata.versions.length === 0) {
      return {
        hasVersions: false,
        message: `No versions found for ${relativePath}`,
        versions: []
      };
    }
    
    // Sort versions by version number (most recent first)
    const sortedVersions = metadata.versions.sort((a, b) => b.version - a.version);
    
    return {
      hasVersions: true,
      totalVersions: metadata.totalVersions,
      currentVersion: metadata.currentVersion,
      versions: sortedVersions,
      relativePath
    };
    
  } catch (error) {
    return {
      hasVersions: false,
      error: error.message,
      versions: []
    };
  }
};

/**
 * Get content of a specific version
 * @param {string} projectRoot - Project root directory
 * @param {string} relativePath - Relative path of the file
 * @param {number} depth - Version depth (1 = most recent, 2 = second most recent, etc.)
 * @returns {Promise<object>} Version content and metadata
 */
export const getVersionContent = async (projectRoot, relativePath, depth = 1) => {
  try {
    const versionList = await listVersions(projectRoot, relativePath);
    
    if (!versionList.hasVersions) {
      throw new Error(`No versions available for ${relativePath}`);
    }
    
    if (depth < 1 || depth > versionList.versions.length) {
      throw new Error(`Invalid depth ${depth}. Available range: 1-${versionList.versions.length}`);
    }
    
    // Get the version at specified depth (1-indexed)
    const targetVersion = versionList.versions[depth - 1];
    const fileVersionDir = getFileVersionDir(projectRoot, relativePath);
    const versionFilePath = path.join(fileVersionDir, targetVersion.file);
    
    // Read version content
    const content = await fs.readFile(versionFilePath, 'utf8');
    
    return {
      success: true,
      content,
      version: targetVersion,
      depth,
      totalVersions: versionList.totalVersions
    };
    
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
};

/**
 * Restore a file to a specific version
 * @param {string} projectRoot - Project root directory
 * @param {string} relativePath - Relative path of the file
 * @param {number} depth - Version depth to restore
 * @param {object} options - Restore options
 * @returns {Promise<object>} Restore result
 */
export const restoreVersion = async (projectRoot, relativePath, depth = 1, options = {}) => {
  try {
    const versionResult = await getVersionContent(projectRoot, relativePath, depth);
    
    if (!versionResult.success) {
      throw new Error(versionResult.error);
    }
    
    const targetFilePath = path.resolve(projectRoot, relativePath);
    
    // Create a backup of current file before restoring (if it exists)
    let currentBackupCreated = false;
    try {
      await fs.access(targetFilePath);
      const currentContent = await fs.readFile(targetFilePath, 'utf8');
      
      if (!options.skipCurrentBackup) {
        await createVersion(projectRoot, relativePath, currentContent, 'revert-backup', {
          message: `Backup before reverting to version ${versionResult.version.version}`,
          author: options.author || 'system'
        });
        currentBackupCreated = true;
      }
    } catch (error) {
      // File doesn't exist, no backup needed
    }
    
    // Ensure target directory exists
    await fs.mkdir(path.dirname(targetFilePath), { recursive: true });
    
    // Restore the version content
    await fs.writeFile(targetFilePath, versionResult.content, 'utf8');
    
    return {
      success: true,
      restoredVersion: versionResult.version.version,
      restoredTimestamp: versionResult.version.timestamp,
      restoredOperation: versionResult.version.operation,
      restoredSize: versionResult.version.size,
      currentBackupCreated,
      relativePath
    };
    
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
};

/**
 * Clean up old versions for a file or entire project
 * @param {string} projectRoot - Project root directory
 * @param {string} relativePath - Relative path of specific file (optional)
 * @param {object} options - Cleanup options
 * @returns {Promise<object>} Cleanup result
 */
export const cleanupVersions = async (projectRoot, relativePath = null, options = {}) => {
  try {
    const { keepVersions = 10, olderThanDays = null, dryRun = false } = options;
    let cleanedFiles = 0;
    let freedSpace = 0;
    const results = [];
    
    if (relativePath) {
      // Clean up specific file
      const fileVersionDir = getFileVersionDir(projectRoot, relativePath);
      const metadata = await loadMetadata(fileVersionDir);
      
      if (metadata.versions.length > keepVersions) {
        const versionsToRemove = metadata.versions.splice(0, metadata.versions.length - keepVersions);
        
        for (const version of versionsToRemove) {
          const versionPath = path.join(fileVersionDir, version.file);
          
          try {
            const stats = await fs.stat(versionPath);
            freedSpace += stats.size;
            
            if (!dryRun) {
              await fs.unlink(versionPath);
            }
            
            cleanedFiles++;
            results.push({
              file: relativePath,
              version: version.version,
              size: stats.size,
              removed: !dryRun
            });
          } catch (error) {
            console.warn(chalk.yellow(`Warning: Could not clean version ${version.file}: ${error.message}`));
          }
        }
        
        if (!dryRun) {
          metadata.totalVersions = metadata.versions.length;
          await saveMetadata(fileVersionDir, metadata);
        }
      }
    } else {
      // Clean up entire project
      const versionDir = getVersionDir(projectRoot);
      
      try {
        const entries = await fs.readdir(versionDir, { withFileTypes: true });
        
        for (const entry of entries) {
          if (entry.isDirectory()) {
            const subResult = await cleanupVersions(projectRoot, entry.name, options);
            cleanedFiles += subResult.cleanedFiles;
            freedSpace += subResult.freedSpace;
            results.push(...subResult.results);
          }
        }
      } catch (error) {
        // Version directory doesn't exist
        return {
          cleanedFiles: 0,
          freedSpace: 0,
          results: [],
          message: 'No version directory found'
        };
      }
    }
    
    return {
      cleanedFiles,
      freedSpace,
      results,
      dryRun
    };
    
  } catch (error) {
    return {
      success: false,
      error: error.message,
      cleanedFiles: 0,
      freedSpace: 0,
      results: []
    };
  }
};

/**
 * Get version statistics for a project
 * @param {string} projectRoot - Project root directory
 * @returns {Promise<object>} Version statistics
 */
export const getVersionStats = async (projectRoot) => {
  try {
    const versionDir = getVersionDir(projectRoot);
    const stats = {
      totalFiles: 0,
      totalVersions: 0,
      totalSize: 0,
      oldestVersion: null,
      newestVersion: null,
      fileStats: []
    };
    
    try {
      const entries = await fs.readdir(versionDir, { withFileTypes: true });
      
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const relativePath = entry.name;
          const versionList = await listVersions(projectRoot, relativePath);
          
          if (versionList.hasVersions) {
            stats.totalFiles++;
            stats.totalVersions += versionList.totalVersions;
            
            const fileSize = versionList.versions.reduce((sum, v) => sum + v.size, 0);
            stats.totalSize += fileSize;
            
            const oldestInFile = versionList.versions[versionList.versions.length - 1];
            const newestInFile = versionList.versions[0];
            
            if (!stats.oldestVersion || oldestInFile.timestamp < stats.oldestVersion) {
              stats.oldestVersion = oldestInFile.timestamp;
            }
            
            if (!stats.newestVersion || newestInFile.timestamp > stats.newestVersion) {
              stats.newestVersion = newestInFile.timestamp;
            }
            
            stats.fileStats.push({
              relativePath,
              versions: versionList.totalVersions,
              size: fileSize,
              oldest: oldestInFile.timestamp,
              newest: newestInFile.timestamp
            });
          }
        }
      }
    } catch (error) {
      // Version directory doesn't exist
      return {
        ...stats,
        message: 'No version directory found'
      };
    }
    
    return stats;
    
  } catch (error) {
    return {
      error: error.message,
      totalFiles: 0,
      totalVersions: 0,
      totalSize: 0
    };
  }
};

// Export utility functions
export {
  getVersionDir,
  getFileVersionDir,
  generateContentHash,
  loadMetadata,
  saveMetadata,
  MAX_VERSIONS,
  VERSION_DIR
};