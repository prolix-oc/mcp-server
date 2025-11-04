import fs from 'fs/promises';
import path from 'path';
import chalk from 'chalk';
import { listVersions, restoreVersion, getVersionStats } from '../utils/version-manager.js';

/**
 * Enhanced revert command with version depth support and comprehensive version management
 * Supports reverting to specific version depths and listing available versions
 */

/**
 * Display version history for a file in a user-friendly format
 * @param {object} versionList - Version list from listVersions
 * @param {string} relativePath - File path for context
 */
const displayVersionHistory = (versionList, relativePath) => {
  if (!versionList.hasVersions) {
    console.log(chalk.yellow(`📂 No version history found for ${relativePath}`));
    console.log(chalk.gray('   Run a push or edit-code operation to create the first version.'));
    return;
  }

  console.log(chalk.blue.bold(`📜 Version History for ${relativePath}`));
  console.log(chalk.gray(`   Total versions: ${versionList.totalVersions}`));
  console.log(chalk.gray(`   Current version: ${versionList.currentVersion}\n`));

  versionList.versions.forEach((version, index) => {
    const depth = index + 1;
    const date = new Date(version.timestamp);
    const sizeKB = Math.round(version.size / 1024 * 100) / 100;
    const isLatest = depth === 1;
    
    const prefix = isLatest ? chalk.green('→') : chalk.gray(' ');
    const depthStr = chalk.cyan(`[${depth}]`);
    const versionStr = chalk.yellow(`v${version.version}`);
    const dateStr = chalk.gray(date.toLocaleString());
    const sizeStr = chalk.gray(`${sizeKB}KB`);
    const operationStr = chalk.blue(version.operation);
    const messageStr = version.message ? chalk.gray(`"${version.message}"`) : '';
    
    console.log(`${prefix} ${depthStr} ${versionStr} ${dateStr} ${sizeStr} ${operationStr} ${messageStr}`);
    
    if (version.author && version.author !== 'system') {
      console.log(`     Author: ${chalk.magenta(version.author)}`);
    }
  });
  
  console.log(chalk.gray('\nUse `revert <file> <depth>` to restore a specific version.'));
  console.log(chalk.gray('Example: `revert myfile.js 2` restores the 2nd most recent version.'));
};

/**
 * Check for legacy .orig backup files and provide migration info
 * @param {string} directory - Base directory
 * @param {string} relativePath - File path
 * @returns {Promise<object>} Legacy backup information
 */
const checkLegacyBackup = async (directory, relativePath) => {
  const absolutePath = path.join(directory, relativePath);
  const parsedPath = path.parse(absolutePath);
  const origBackupPath = path.join(parsedPath.dir, `${parsedPath.name}.orig${parsedPath.ext}`);
  
  try {
    const stats = await fs.stat(origBackupPath);
    return {
      exists: true,
      path: origBackupPath,
      size: stats.size,
      modified: stats.mtime
    };
  } catch (error) {
    return {
      exists: false
    };
  }
};

/**
 * Migrate legacy .orig backup to version system
 * @param {string} directory - Base directory
 * @param {string} relativePath - File path
 * @param {object} legacyInfo - Legacy backup info
 * @returns {Promise<boolean>} Migration success
 */
const migrateLegacyBackup = async (directory, relativePath, legacyInfo) => {
  try {
    const content = await fs.readFile(legacyInfo.path, 'utf8');
    
    const { createVersion } = await import('../utils/version-manager.js');
    const versionInfo = await createVersion(
      directory,
      relativePath,
      content,
      'legacy-migration',
      {
        author: 'migration',
        message: 'Migrated from .orig backup',
        forceVersion: true
      }
    );
    
    if (versionInfo.success) {
      console.log(chalk.green(`   ✓ Migrated legacy backup to version ${versionInfo.version}`));
      
      // Optionally remove the .orig file after successful migration
      // await fs.unlink(legacyInfo.path);
      // console.log(chalk.gray(`   • Removed legacy backup file`));
      
      return true;
    }
    
    return false;
  } catch (error) {
    console.warn(chalk.yellow(`   ⚠ Legacy migration failed: ${error.message}`));
    return false;
  }
};

/**
 * Enhanced revert command handler with version depth support
 * @param {string} directory - Base directory
 * @param {string} relativePath - File path to revert
 * @param {number|string} depth - Version depth (1 = most recent, 2 = second most recent, etc.)
 * @param {object} options - Revert options
 * @returns {Promise<boolean>} Success status
 */
export async function handleRevertCommand(directory, relativePath, depth = 1, options = {}) {
  const startTime = Date.now();
  
  try {
    if (!relativePath) {
      console.error(chalk.red('❌ Error: You must specify a file to revert.'));
      return false;
    }

    console.log(chalk.blue(`🔄 Enhanced Revert: ${relativePath}`));
    
    // Handle special commands
    if (depth === 'list' || depth === '--list' || options.list) {
      const versionList = await listVersions(directory, relativePath);
      displayVersionHistory(versionList, relativePath);
      return true;
    }
    
    if (depth === 'stats' || depth === '--stats' || options.stats) {
      const stats = await getVersionStats(directory);
      console.log(chalk.blue.bold('📊 Version Statistics'));
      console.log(chalk.gray(`   Total files with versions: ${stats.totalFiles}`));
      console.log(chalk.gray(`   Total versions: ${stats.totalVersions}`));
      console.log(chalk.gray(`   Total size: ${Math.round(stats.totalSize / 1024 / 1024 * 100) / 100}MB`));
      
      if (stats.oldestVersion) {
        console.log(chalk.gray(`   Oldest version: ${new Date(stats.oldestVersion).toLocaleString()}`));
      }
      if (stats.newestVersion) {
        console.log(chalk.gray(`   Newest version: ${new Date(stats.newestVersion).toLocaleString()}`));
      }
      
      if (stats.fileStats.length > 0) {
        console.log(chalk.blue('\n📁 Per-file statistics:'));
        stats.fileStats.forEach(file => {
          const sizeKB = Math.round(file.size / 1024 * 100) / 100;
          console.log(chalk.gray(`   ${file.relativePath}: ${file.versions} versions, ${sizeKB}KB`));
        });
      }
      
      return true;
    }
    
    // Convert depth to number and validate
    const depthNum = parseInt(depth, 10);
    if (isNaN(depthNum) || depthNum < 1) {
      throw new Error(`Invalid depth "${depth}". Must be a positive number or "list".`);
    }
    
    console.log(chalk.gray(`   Target depth: ${depthNum} (${depthNum === 1 ? 'most recent' : `${depthNum}${depthNum === 2 ? 'nd' : depthNum === 3 ? 'rd' : 'th'} most recent`})`));
    
    // Check for legacy backup first
    const legacyInfo = await checkLegacyBackup(directory, relativePath);
    
    // Try version system first
    const versionList = await listVersions(directory, relativePath);
    
    if (!versionList.hasVersions) {
      // No version history - check for legacy backup
      if (legacyInfo.exists) {
        console.log(chalk.yellow('⚠ No version history found, but legacy .orig backup detected.'));
        
        if (depthNum === 1 && !options.noLegacy) {
          // Revert from legacy backup
          console.log(chalk.blue('   Using legacy .orig backup for revert...'));
          
          const absolutePath = path.join(directory, relativePath);
          
          try {
            await fs.copyFile(legacyInfo.path, absolutePath);
            console.log(chalk.green.bold(`✅ Successfully reverted "${relativePath}" from legacy backup.`));
            console.log(chalk.gray(`   Legacy backup: ${path.basename(legacyInfo.path)}`));
            
            // Offer to migrate the legacy backup
            if (options.migrate || options.autoMigrate) {
              console.log(chalk.blue('   Migrating legacy backup to version system...'));
              await migrateLegacyBackup(directory, relativePath, legacyInfo);
            } else {
              console.log(chalk.gray('   Tip: Use --migrate to convert this backup to the version system.'));
            }
            
            return true;
          } catch (error) {
            throw new Error(`Legacy revert failed: ${error.message}`);
          }
        } else {
          console.log(chalk.red(`❌ Cannot revert to depth ${depthNum} using legacy backup (only depth 1 supported).`));
          console.log(chalk.gray('   Use --migrate to convert to version system for full depth support.'));
          return false;
        }
      } else {
        console.log(chalk.red(`❌ No version history or legacy backup found for "${relativePath}".`));
        console.log(chalk.gray('   File has not been modified through push or edit-code operations.'));
        return false;
      }
    }
    
    // Validate depth against available versions
    if (depthNum > versionList.totalVersions) {
      console.log(chalk.red(`❌ Depth ${depthNum} exceeds available versions (${versionList.totalVersions}).`));
      console.log(chalk.gray('   Use "revert <file> list" to see available versions.'));
      return false;
    }
    
    // Show version information
    const targetVersion = versionList.versions[depthNum - 1];
    console.log(chalk.gray(`   Target version: v${targetVersion.version} (${new Date(targetVersion.timestamp).toLocaleString()})`));
    console.log(chalk.gray(`   Operation: ${targetVersion.operation}, Size: ${Math.round(targetVersion.size / 1024 * 100) / 100}KB`));
    
    if (targetVersion.message) {
      console.log(chalk.gray(`   Message: "${targetVersion.message}"`));
    }
    
    // Confirm if interactive mode
    if (options.interactive && !options.force) {
      // In a real implementation, you'd use a prompt library here
      console.log(chalk.yellow(`⚠ This will revert ${relativePath} to version ${targetVersion.version}.`));
      console.log(chalk.gray('   Current file will be backed up before revert.'));
      // For now, proceed automatically
    }
    
    // Perform the revert
    console.log(chalk.blue('   Performing version restore...'));
    const restoreResult = await restoreVersion(directory, relativePath, depthNum, {
      skipCurrentBackup: options.skipBackup,
      author: options.author || 'user'
    });
    
    if (!restoreResult.success) {
      throw new Error(restoreResult.error);
    }
    
    const duration = Date.now() - startTime;
    console.log(chalk.green.bold(`✅ Successfully reverted "${relativePath}" to version ${restoreResult.restoredVersion}`));
    console.log(chalk.gray(`   Restored from: ${new Date(restoreResult.restoredTimestamp).toLocaleString()}`));
    console.log(chalk.gray(`   Size: ${Math.round(restoreResult.restoredSize / 1024 * 100) / 100}KB, Duration: ${duration}ms`));
    
    if (restoreResult.currentBackupCreated) {
      console.log(chalk.gray(`   Current version backed up before revert`));
    }
    
    return true;
    
  } catch (error) {
    console.error(chalk.red.bold(`❌ Revert failed: ${error.message}`));
    
    if (process.env.DEBUG) {
      console.error(chalk.red(error.stack));
    }
    
    return false;
  }
}

/**
 * Clean up old versions command
 * @param {string} directory - Base directory
 * @param {string} relativePath - File path (optional, cleans all if not specified)
 * @param {object} options - Cleanup options
 * @returns {Promise<boolean>} Success status
 */
export async function handleVersionCleanupCommand(directory, relativePath = null, options = {}) {
  try {
    console.log(chalk.blue(`🧹 Version Cleanup${relativePath ? ` for ${relativePath}` : ' (all files)'}`));
    
    const { cleanupVersions } = await import('../utils/version-manager.js');
    
    const cleanupOptions = {
      keepVersions: options.keep || 10,
      olderThanDays: options.olderThan || null,
      dryRun: options.dryRun || false
    };
    
    if (cleanupOptions.dryRun) {
      console.log(chalk.yellow('   🔍 Dry run mode - no files will be deleted'));
    }
    
    const result = await cleanupVersions(directory, relativePath, cleanupOptions);
    
    if (result.cleanedFiles > 0) {
      console.log(chalk.green(`✅ Cleanup completed: ${result.cleanedFiles} old versions ${result.dryRun ? 'would be' : ''} removed`));
      console.log(chalk.gray(`   Space ${result.dryRun ? 'that would be' : ''} freed: ${Math.round(result.freedSpace / 1024 / 1024 * 100) / 100}MB`));
    } else {
      console.log(chalk.gray('📁 No old versions found to clean up'));
    }
    
    if (result.results.length > 0 && options.verbose) {
      console.log(chalk.blue('\n📋 Detailed results:'));
      result.results.forEach(item => {
        const sizeKB = Math.round(item.size / 1024 * 100) / 100;
        console.log(chalk.gray(`   ${item.file} v${item.version}: ${sizeKB}KB ${item.removed ? 'removed' : 'would be removed'}`));
      });
    }
    
    return true;
    
  } catch (error) {
    console.error(chalk.red.bold(`❌ Cleanup failed: ${error.message}`));
    return false;
  }
}

/**
 * Legacy revert function for backward compatibility
 * @param {string} directory - Base directory
 * @param {string} relativePath - File path
 * @returns {Promise<void>}
 */
export async function handleLegacyRevertCommand(directory, relativePath) {
  const result = await handleRevertCommand(directory, relativePath, 1, { noLegacy: false });
  if (!result) {
    process.exit(1);
  }
}

// Export utilities
export {
  displayVersionHistory,
  checkLegacyBackup,
  migrateLegacyBackup
};