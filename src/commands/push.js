import fs from "fs/promises";
import path from "path";
import chalk from "chalk";
import prettier from "prettier";
import { checkWritePermission } from "../utils/security.js";
import { createVersion } from "../utils/version-manager.js";

/**
 * Enhanced push command with version tracking, content preservation, and Prettier integration
 * Now includes comprehensive version management for all file changes
 */

// Configuration
const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB
const CHUNK_SIZE = 1024 * 1024; // 1MB chunks
const MAX_LINES = 50000; // Increased for large generated files

/**
 * Enhanced content encoding to preserve complex JavaScript strings
 * @param {string} content - Raw content
 * @returns {string} Safely encoded content
 */
const encodeContent = (content) => {
  if (typeof content !== 'string') {
    throw new Error('Content must be a string');
  }
  
  // Handle content that might have been corrupted during transmission
  // This preserves template literals, string interpolation, and special characters
  return content
    .replace(/\r\n/g, '\n')  // Normalize line endings
    .replace(/\r/g, '\n')    // Handle Mac line endings
    .trim();
};

/**
 * Enhanced content decoding for safe file writing
 * @param {string} encodedContent - Encoded content
 * @returns {string} Decoded content ready for writing
 */
const decodeContent = (encodedContent) => {
  // Ensure content integrity is maintained
  return encodedContent;
};

/**
 * Determine if content should be formatted with Prettier
 * @param {string} filePath - File path
 * @param {string} content - File content
 * @returns {boolean} Whether to format
 */
const shouldFormat = (filePath, content) => {
  const ext = path.extname(filePath).toLowerCase();
  const formattableExtensions = ['.js', '.jsx', '.ts', '.tsx', '.json', '.css', '.html', '.md'];
  
  // Check if file extension is formattable
  if (!formattableExtensions.includes(ext)) {
    return false;
  }
  
  // Skip formatting for very large files (performance)
  if (content.length > 1024 * 1024) { // > 1MB
    return false;
  }
  
  // Skip if content appears to be intentionally unformatted
  if (content.includes('// prettier-ignore-file') || content.includes('/* prettier-ignore */')) {
    return false;
  }
  
  return true;
};

/**
 * Enhanced Prettier formatting with robust error handling
 * @param {string} content - Content to format
 * @param {string} filePath - File path for parser detection
 * @returns {Promise<{formatted: string, success: boolean, error?: string}>}
 */
const formatWithPrettier = async (content, filePath) => {
  try {
    const ext = path.extname(filePath).toLowerCase();
    
    // Determine appropriate parser
    let parser;
    switch (ext) {
      case '.js':
      case '.jsx':
        parser = 'babel';
        break;
      case '.ts':
      case '.tsx':
        parser = 'typescript';
        break;
      case '.json':
        parser = 'json';
        break;
      case '.css':
        parser = 'css';
        break;
      case '.html':
        parser = 'html';
        break;
      case '.md':
        parser = 'markdown';
        break;
      default:
        parser = 'babel'; // Default fallback
    }
    
    // Get Prettier config or use defaults
    const prettierConfig = {
      parser,
      semi: true,
      singleQuote: true,
      tabWidth: 2,
      trailingComma: 'es5',
      printWidth: 80,
      ...(await prettier.resolveConfig(filePath) || {})
    };
    
    const formatted = await prettier.format(content, prettierConfig);
    
    return {
      formatted,
      success: true
    };
    
  } catch (error) {
    return {
      formatted: content,
      success: false,
      error: error.message
    };
  }
};

/**
 * Validate content integrity and detect corruption
 * @param {string} content - Content to validate
 * @param {string} filePath - File path for context
 * @returns {Object} Validation result
 */
const validateContentIntegrity = (content, filePath) => {
  const issues = [];
  const warnings = [];
  
  // Check for common corruption patterns
  const corruptionPatterns = [
    {
      pattern: /\$\{[^}]*\}/g,
      message: 'Template literal expressions detected',
      type: 'warning'
    },
    {
      pattern: /`[^`]*`/g,
      message: 'Template literals detected',
      type: 'warning'
    },
    {
      pattern: /\}\s*\{/g,
      message: 'Potential object/function corruption',
      type: 'check'
    },
    {
      pattern: /console\.log\(\s*\)/g,
      message: 'Empty console.log detected (possible content loss)',
      type: 'warning'
    },
    {
      pattern: /if\s*\(\s*\)\s*\{/g,
      message: 'Empty conditional detected (possible content loss)',
      type: 'error'
    }
  ];
  
  corruptionPatterns.forEach(({ pattern, message, type }) => {
    const matches = content.match(pattern);
    if (matches) {
      const entry = `${message} (${matches.length} occurrences)`;
      if (type === 'error') {
        issues.push(entry);
      } else if (type === 'warning') {
        warnings.push(entry);
      }
    }
  });
  
  // Check for incomplete lines
  const lines = content.split('\n');
  const incompleteLines = lines.filter((line, index) => {
    // Look for lines that might be incomplete
    return line.trim().length > 0 && 
           !line.includes('//') && 
           !line.includes('/*') &&
           (line.endsWith(',') && !line.includes('(') && !line.includes('['));
  });
  
  if (incompleteLines.length > lines.length * 0.3) {
    warnings.push('High number of potentially incomplete lines detected');
  }
  
  return {
    isValid: issues.length === 0,
    issues,
    warnings,
    stats: {
      lines: lines.length,
      size: Buffer.byteLength(content, 'utf8'),
      templateLiterals: (content.match(/`[^`]*`/g) || []).length,
      interpolations: (content.match(/\$\{[^}]*\}/g) || []).length
    }
  };
};

/**
 * Create legacy backup for compatibility (in addition to version tracking)
 * @param {string} absolutePath - Path to backup
 * @returns {Promise<Object>} Backup information
 */
const createLegacyBackup = async (absolutePath) => {
  const parsedPath = path.parse(absolutePath);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  
  const backupInfo = {
    original: absolutePath,
    timestamp,
    backups: []
  };
  
  try {
    // Create .orig backup for compatibility with existing tools
    const origBackup = path.join(
      parsedPath.dir,
      `${parsedPath.name}.orig${parsedPath.ext}`
    );
    
    await fs.copyFile(absolutePath, origBackup);
    backupInfo.backups.push({
      path: origBackup,
      type: 'original',
      size: (await fs.stat(origBackup)).size
    });
    
    console.log(chalk.gray(`✓ Legacy backup: ${path.basename(origBackup)}`));
    
    return backupInfo;
    
  } catch (error) {
    throw new Error(`Legacy backup creation failed: ${error.message}`);
  }
};

/**
 * Write content with integrity verification
 * @param {string} filePath - Target file path
 * @param {string} content - Content to write
 * @returns {Promise<Object>} Write result with verification
 */
const writeWithVerification = async (filePath, content) => {
  const originalSize = Buffer.byteLength(content, 'utf8');
  
  // Write content
  await fs.writeFile(filePath, content, 'utf8');
  
  // Verify integrity
  const writtenContent = await fs.readFile(filePath, 'utf8');
  const writtenSize = Buffer.byteLength(writtenContent, 'utf8');
  
  const verification = {
    success: writtenContent === content,
    originalSize,
    writtenSize,
    sizeMatch: originalSize === writtenSize,
    contentMatch: writtenContent === content
  };
  
  if (!verification.success) {
    throw new Error(`Content verification failed: size match=${verification.sizeMatch}, content match=${verification.contentMatch}`);
  }
  
  return verification;
};

/**
 * Enhanced push command with comprehensive version tracking
 * @param {string} directory - Base directory
 * @param {string} relativePath - Relative file path
 * @param {string} content - File content
 * @param {Object} options - Push options
 * @returns {Promise<boolean>} Success status
 */
export async function handleEnhancedPushCommand(directory, relativePath, content, options = {}) {
  const startTime = Date.now();
  
  try {
    console.log(chalk.blue(`📝 Enhanced Push with Version Tracking: ${relativePath}`));
    
    // Input validation
    if (!relativePath || typeof relativePath !== 'string') {
      throw new Error('File path is required and must be a string');
    }
    
    if (content === undefined || content === null) {
      throw new Error('Content is required');
    }
    
    if (typeof content !== 'string') {
      content = String(content);
      console.log(chalk.yellow('⚠ Content converted to string'));
    }
    
    // Enhanced content encoding
    const encodedContent = encodeContent(content);
    console.log(chalk.gray(`   Original size: ${Buffer.byteLength(content, 'utf8')} bytes`));
    console.log(chalk.gray(`   Encoded size: ${Buffer.byteLength(encodedContent, 'utf8')} bytes`));
    
    // Content integrity validation
    const integrity = validateContentIntegrity(encodedContent, relativePath);
    
    if (integrity.warnings.length > 0) {
      console.log(chalk.yellow('⚠ Content warnings:'));
      integrity.warnings.forEach(warning => 
        console.log(chalk.yellow(`   • ${warning}`))
      );
    }
    
    if (!integrity.isValid && !options.force) {
      console.log(chalk.red('❌ Content integrity issues:'));
      integrity.issues.forEach(issue => 
        console.log(chalk.red(`   • ${issue}`))
      );
      throw new Error('Content integrity validation failed. Use force option to override.');
    }
    
    console.log(chalk.gray(`   Content stats: ${integrity.stats.lines} lines, ${integrity.stats.templateLiterals} template literals, ${integrity.stats.interpolations} interpolations`));
    
    // Check permissions
    const isWritable = await checkWritePermission(directory);
    if (!isWritable) {
      throw new Error('No write permission in target directory');
    }
    
    const absolutePath = path.resolve(directory, relativePath);
    
    // Check if file exists and read current content for version tracking
    let fileExists = false;
    let currentContent = null;
    try {
      currentContent = await fs.readFile(absolutePath, 'utf8');
      fileExists = true;
    } catch {
      // File doesn't exist
    }
    
    // Create version before modification (if file exists)
    let versionInfo = null;
    if (fileExists && currentContent && !options.skipVersioning) {
      console.log(chalk.blue('📦 Creating version backup...'));
      try {
        versionInfo = await createVersion(
          directory, 
          relativePath, 
          currentContent, 
          'push', 
          {
            author: options.author || 'system',
            message: options.message || 'Pre-push backup',
            forceVersion: options.forceVersion
          }
        );
        
        if (versionInfo.success) {
          console.log(chalk.green(`   ✓ Version ${versionInfo.version} created`));
        } else if (versionInfo.skipped) {
          console.log(chalk.gray(`   • ${versionInfo.reason}`));
        }
      } catch (versionError) {
        console.warn(chalk.yellow(`   ⚠ Version creation failed: ${versionError.message}`));
        if (options.requireVersioning) {
          throw new Error(`Version tracking required but failed: ${versionError.message}`);
        }
      }
    }
    
    // Create legacy backup if needed (for compatibility)
    let legacyBackupInfo = null;
    if (fileExists && !options.skipLegacyBackup) {
      try {
        legacyBackupInfo = await createLegacyBackup(absolutePath);
      } catch (error) {
        console.warn(chalk.yellow(`   ⚠ Legacy backup failed: ${error.message}`));
      }
    }
    
    // Determine final content (with or without formatting)
    let finalContent = encodedContent;
    
    if (shouldFormat(relativePath, encodedContent) && !options.skipFormatting) {
      console.log(chalk.gray('   Formatting with Prettier...'));
      const formatResult = await formatWithPrettier(encodedContent, absolutePath);
      
      if (formatResult.success) {
        finalContent = formatResult.formatted;
        console.log(chalk.gray('   ✓ Code formatted successfully'));
      } else {
        console.log(chalk.yellow(`   ⚠ Formatting failed: ${formatResult.error}`));
        if (options.requireFormatting) {
          throw new Error(`Prettier formatting required but failed: ${formatResult.error}`);
        }
      }
    }
    
    // Ensure directory exists
    await fs.mkdir(path.dirname(absolutePath), { recursive: true });
    
    // Write with verification
    const verification = await writeWithVerification(absolutePath, finalContent);
    
    const duration = Date.now() - startTime;
    const sizeKB = Math.round(verification.writtenSize / 1024 * 100) / 100;
    
    console.log(chalk.green.bold(`✅ Successfully ${fileExists ? 'updated' : 'created'} ${relativePath}`));
    console.log(chalk.gray(`   Size: ${sizeKB}KB, Duration: ${duration}ms`));
    console.log(chalk.gray(`   Integrity: ${verification.contentMatch ? '✓' : '✗'} verified`));
    
    if (versionInfo && versionInfo.success) {
      console.log(chalk.gray(`   Version: ${versionInfo.version} (${versionInfo.totalVersions} total)`));
    }
    
    if (legacyBackupInfo) {
      console.log(chalk.gray(`   Legacy backups: ${legacyBackupInfo.backups.length} created`));
    }
    
    return true;
    
  } catch (error) {
    console.error(chalk.red.bold(`❌ Enhanced push failed: ${error.message}`));
    
    if (process.env.DEBUG) {
      console.error(chalk.red(error.stack));
    }
    
    return false;
  }
}

/**
 * Backward compatibility wrapper
 */
export async function handlePushCommand(directory, relativePath, content, options = {}) {
  return handleEnhancedPushCommand(directory, relativePath, content, options);
}

/**
 * Large file push handler with chunking support
 * @param {string} directory - Base directory
 * @param {string} relativePath - Relative file path
 * @param {string} content - File content
 * @param {Object} metadata - File metadata
 * @returns {Promise<boolean>} Success status
 */
export async function handleLargePushCommand(directory, relativePath, content, metadata = {}) {
  const contentSize = Buffer.byteLength(content, 'utf8');
  
  console.log(chalk.blue(`📄 Large File Push: ${relativePath} (${Math.round(contentSize / 1024 / 1024 * 100) / 100}MB)`));
  
  if (contentSize > MAX_FILE_SIZE) {
    throw new Error(`File too large: ${Math.round(contentSize / 1024 / 1024)}MB exceeds limit of ${Math.round(MAX_FILE_SIZE / 1024 / 1024)}MB`);
  }
  
  // Use enhanced push with special options for large files
  const options = {
    skipFormatting: true, // Skip formatting for large files
    force: metadata.force || false,
    skipLegacyBackup: metadata.skipBackup || false,
    author: metadata.author || 'system',
    message: metadata.message || `Large file push (${Math.round(contentSize / 1024)}KB)`,
    ...metadata
  };
  
  return handleEnhancedPushCommand(directory, relativePath, content, options);
}

/**
 * Validate content before push
 * @param {string} content - Content to validate
 * @param {string} filePath - File path for context
 * @returns {Object} Validation result
 */
export const validateContent = (content, filePath) => {
  const size = Buffer.byteLength(content, 'utf8');
  const lines = content.split('\n').length;
  
  return {
    isValid: size <= MAX_FILE_SIZE && lines <= MAX_LINES,
    size,
    sizeFormatted: `${Math.round(size / 1024 * 100) / 100}KB`,
    lines,
    warnings: [
      ...(size > MAX_FILE_SIZE ? [`File size ${Math.round(size / 1024 / 1024)}MB exceeds ${Math.round(MAX_FILE_SIZE / 1024 / 1024)}MB limit`] : []),
      ...(lines > MAX_LINES ? [`Line count ${lines} exceeds ${MAX_LINES} limit`] : [])
    ]
  };
};

/**
 * Validate syntax for supported file types
 * @param {string} content - Content to validate
 * @param {string} filePath - File path for context
 * @returns {Promise<Object>} Syntax validation result
 */
export const validateSyntax = async (content, filePath) => {
  const ext = path.extname(filePath).toLowerCase();
  const errors = [];
  const warnings = [];
  
  try {
    switch (ext) {
      case '.json':
        try {
          JSON.parse(content);
        } catch (error) {
          errors.push(`Invalid JSON: ${error.message}`);
        }
        break;
        
      case '.js':
      case '.jsx':
      case '.ts':
      case '.tsx':
        // Basic syntax validation using Prettier
        try {
          await prettier.format(content, {
            parser: ext.includes('ts') ? 'typescript' : 'babel',
            filepath: filePath
          });
        } catch (error) {
          if (error.message.includes('SyntaxError')) {
            errors.push(`Syntax error: ${error.message}`);
          } else {
            warnings.push(`Formatting issue: ${error.message}`);
          }
        }
        break;
        
      default:
        // No specific validation for other file types
        break;
    }
    
    return {
      success: errors.length === 0,
      errors,
      warnings
    };
    
  } catch (error) {
    return {
      success: false,
      errors: [`Validation failed: ${error.message}`],
      warnings: []
    };
  }
};

// Export utilities
export {
  encodeContent,
  decodeContent,
  shouldFormat,
  formatWithPrettier,
  validateContentIntegrity,
  createLegacyBackup,
  writeWithVerification,
  MAX_FILE_SIZE,
  CHUNK_SIZE,
  MAX_LINES
};