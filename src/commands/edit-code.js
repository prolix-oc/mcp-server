import fs from "fs/promises";
import path from "path";
import chalk from "chalk";
import Parser from "tree-sitter";
import JavaScript from "tree-sitter-javascript";
import TypeScript from "tree-sitter-typescript";
import prettier from "prettier";
import { createVersion } from "../utils/version-manager.js";

// Language registry for more maintainable language support
const LANGUAGE_REGISTRY = {
  js: () => JavaScript,
  javascript: () => JavaScript,
  ts: () => TypeScript.typescript,
  typescript: () => TypeScript.typescript,
  tsx: () => TypeScript.tsx,
  jsx: () => JavaScript,
  go: () => import("tree-sitter-go"),
  cpp: () => import("tree-sitter-cpp"),
  c: () => import("tree-sitter-cpp"),
  csharp: () => import("tree-sitter-c-sharp"),
  cs: () => import("tree-sitter-c-sharp"),
  lua: () => import("tree-sitter-lua"),
  php: () => import("tree-sitter-php"),
  json: () => import("tree-sitter-json"),
  yaml: () => import("tree-sitter-yaml"),
  yml: () => import("tree-sitter-yaml"),
};

// Valid action types enum
const EDIT_ACTIONS = {
  REPLACE: "REPLACE",
  INSERT_AFTER: "INSERT_AFTER", 
  INSERT_BEFORE: "INSERT_BEFORE",
  DELETE: "DELETE"
};

// Target node types for different languages
const TARGET_NODE_TYPES = {
  javascript: [
    "function_declaration",
    "arrow_function", 
    "method_definition",
    "class_declaration",
    "if_statement",
    "for_statement",
    "while_statement",
    "expression_statement",
    "variable_declaration",
    "block",
    "object",
    "array"
  ],
  typescript: [
    "function_declaration",
    "arrow_function",
    "method_definition", 
    "class_declaration",
    "interface_declaration",
    "type_alias_declaration",
    "if_statement",
    "for_statement",
    "while_statement",
    "expression_statement",
    "variable_declaration",
    "block",
    "object",
    "array"
  ],
  go: [
    "function_declaration",
    "method_declaration",
    "type_declaration",
    "if_statement",
    "for_statement",
    "block",
    "expression_statement"
  ],
  cpp: [
    "function_definition",
    "class_specifier",
    "if_statement", 
    "for_statement",
    "while_statement",
    "compound_statement",
    "expression_statement"
  ]
};

/**
 * Enhanced structural fingerprinting with better precision and context awareness
 * @param {Parser.SyntaxNode} node - The node to fingerprint
 * @param {number} maxDepth - Maximum depth to traverse for performance
 * @returns {Array} Enhanced fingerprint with type, depth, field, and text hash
 */
const createStructuralFingerprint = (node, maxDepth = 5) => {
  const fingerprint = [];
  const cursor = node.walk();
  let depth = 0;

  const traverseNode = () => {
    if (depth > maxDepth) return false;
    
    if (cursor.nodeIsNamed) {
      // Create a more detailed fingerprint entry
      const entry = {
        type: cursor.nodeType,
        depth,
        fieldName: cursor.currentFieldName || null,
        // Add text hash for leaf nodes to improve precision
        textHash: cursor.currentNode.childCount === 0 
          ? hashString(cursor.currentNode.text.trim()) 
          : null,
        startPosition: cursor.currentNode.startPosition,
        endPosition: cursor.currentNode.endPosition
      };
      fingerprint.push(entry);
    }

    if (cursor.gotoFirstChild()) {
      depth++;
      do {
        traverseNode();
      } while (cursor.gotoNextSibling());
      cursor.gotoParent();
      depth--;
    }
  };

  traverseNode();
  return fingerprint;
};

/**
 * Simple string hash function for text comparison
 * @param {string} str - String to hash
 * @returns {number} Hash value
 */
const hashString = (str) => {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32-bit integer
  }
  return Math.abs(hash);
};

/**
 * Conservative input sanitization that preserves JavaScript syntax
 * Only performs minimal, safe normalizations without removing valid code constructs
 * @param {string} input - Raw input string
 * @returns {string} Safely normalized string
 */
const sanitizeCliInput = (input) => {
  if (typeof input !== 'string') {
    throw new Error('Input must be a string');
  }
  
  // Only perform minimal, safe normalizations
  return input
    .replace(/\r\n/g, '\n')      // Normalize Windows line endings to Unix
    .replace(/\r/g, '\n')        // Handle old Mac line endings
    .trimEnd();                  // Remove trailing whitespace/newlines only
  
  // NOTE: Removed aggressive sanitization that was removing:
  // - Escape characters from quotes (could break template literals)
  // - Tab-to-space conversion (could break indentation-sensitive code)  
  // - Leading trim (could break indentation structure)
};

/**
 * Validates that input preserves essential JavaScript constructs
 * @param {string} input - Input to validate
 * @param {string} language - Programming language
 * @returns {object} Validation result with warnings
 */
const validateCodeIntegrity = (input, language) => {
  const warnings = [];
  
  if (language === 'javascript' || language === 'typescript' || language === 'jsx' || language === 'tsx') {
    // Check for potentially problematic patterns
    const templateLiteralCount = (input.match(/`[^`]*`/g) || []).length;
    const backticksCount = (input.match(/`/g) || []).length;
    
    // Warn if backticks don't appear to be properly paired
    if (backticksCount % 2 !== 0) {
      warnings.push('Unpaired backticks detected - template literals may be malformed');
    }
    
    // Check for common escape sequences that should be preserved
    const escapedQuotes = (input.match(/\\['"`]/g) || []).length;
    if (escapedQuotes > 0) {
      warnings.push(`${escapedQuotes} escaped quote(s) detected - ensure they are preserved`);
    }
    
    // Check for regex patterns that might be sensitive to changes
    const regexPatterns = (input.match(/\/[^\/\n]+\/[gimsuyx]*/g) || []).length;
    if (regexPatterns > 0) {
      warnings.push(`${regexPatterns} regex pattern(s) detected - validate after edit`);
    }
  }
  
  return { warnings };
};

/**
 * Automatically detect language from file extension
 * @param {string} filePath - Path to the file
 * @returns {string} Detected language key
 */
const detectLanguageFromPath = (filePath) => {
  const ext = path.extname(filePath).toLowerCase().slice(1);
  const extMap = {
    'js': 'javascript',
    'mjs': 'javascript', 
    'cjs': 'javascript',
    'jsx': 'jsx',
    'ts': 'typescript',
    'tsx': 'tsx',
    'go': 'go',
    'cpp': 'cpp',
    'cc': 'cpp',
    'cxx': 'cpp',
    'c': 'c',
    'cs': 'csharp',
    'lua': 'lua',
    'php': 'php',
    'json': 'json',
    'yaml': 'yaml',
    'yml': 'yaml'
  };
  
  return extMap[ext] || 'javascript'; // Default to JavaScript
};

/**
 * Enhanced node finder with multiple matching strategies
 * @param {Parser.SyntaxNode} rootNode - Root node to search from
 * @param {Array} targetFingerprint - Target fingerprint to match
 * @param {string} language - Programming language for context
 * @returns {Parser.SyntaxNode|null} Matching node or null
 */
const findMatchingNodeEnhanced = async (rootNode, targetFingerprint, language) => {
  const nodeTypes = TARGET_NODE_TYPES[language] || TARGET_NODE_TYPES.javascript;
  
  // Strategy 1: Exact fingerprint match
  const exactMatch = findByExactFingerprint(rootNode, targetFingerprint);
  if (exactMatch) return exactMatch;
  
  // Strategy 2: Fuzzy fingerprint match (allowing small variations)
  const fuzzyMatch = findByFuzzyFingerprint(rootNode, targetFingerprint, 0.85);
  if (fuzzyMatch) return fuzzyMatch;
  
  // Strategy 3: Structural similarity for known node types
  const structuralMatch = findByStructuralSimilarity(rootNode, targetFingerprint, nodeTypes);
  return structuralMatch;
};

/**
 * Find node by exact fingerprint match
 */
const findByExactFingerprint = (rootNode, targetFingerprint) => {
  const queue = [rootNode];
  
  while (queue.length > 0) {
    const node = queue.shift();
    const nodeFingerprint = createStructuralFingerprint(node);
    
    if (JSON.stringify(nodeFingerprint) === JSON.stringify(targetFingerprint)) {
      return node;
    }
    
    queue.push(...node.namedChildren);
  }
  
  return null;
};

/**
 * Find node by fuzzy fingerprint match using similarity threshold
 */
const findByFuzzyFingerprint = (rootNode, targetFingerprint, threshold = 0.85) => {
  const queue = [rootNode];
  let bestMatch = null;
  let bestSimilarity = 0;
  
  while (queue.length > 0) {
    const node = queue.shift();
    const nodeFingerprint = createStructuralFingerprint(node);
    const similarity = calculateFingerprintSimilarity(nodeFingerprint, targetFingerprint);
    
    if (similarity >= threshold && similarity > bestSimilarity) {
      bestMatch = node;
      bestSimilarity = similarity;
    }
    
    queue.push(...node.namedChildren);
  }
  
  return bestMatch;
};

/**
 * Calculate similarity between two fingerprints
 */
const calculateFingerprintSimilarity = (fp1, fp2) => {
  if (fp1.length === 0 && fp2.length === 0) return 1;
  if (fp1.length === 0 || fp2.length === 0) return 0;
  
  const maxLength = Math.max(fp1.length, fp2.length);
  let matches = 0;
  
  for (let i = 0; i < Math.min(fp1.length, fp2.length); i++) {
    if (fp1[i].type === fp2[i].type && fp1[i].depth === fp2[i].depth) {
      matches++;
    }
  }
  
  return matches / maxLength;
};

/**
 * Find node by structural similarity for specific node types
 */
const findByStructuralSimilarity = (rootNode, targetFingerprint, nodeTypes) => {
  const candidates = rootNode.descendantsOfType(nodeTypes);
  
  for (const candidate of candidates) {
    const candidateFingerprint = createStructuralFingerprint(candidate);
    const similarity = calculateFingerprintSimilarity(candidateFingerprint, targetFingerprint);
    
    if (similarity >= 0.7) { // Lower threshold for structural matching
      return candidate;
    }
  }
  
  return null;
};

/**
 * Validate edit action parameters with enhanced error messages
 * @param {string} action - The edit action
 * @param {string} targetCode - Target code to find
 * @param {string} newCode - New code for replacements/insertions
 * @throws {Error} If validation fails
 */
const validateEditParameters = (action, targetCode, newCode) => {
  if (!Object.values(EDIT_ACTIONS).includes(action.toUpperCase())) {
    throw new Error(`Invalid action: ${action}. Must be one of: ${Object.values(EDIT_ACTIONS).join(', ')}`);
  }
  
  if (!targetCode || targetCode.trim().length === 0) {
    throw new Error('Target code cannot be empty');
  }
  
  if ((action === 'REPLACE' || action === 'INSERT_AFTER' || action === 'INSERT_BEFORE') && !newCode) {
    throw new Error(`Action ${action} requires newCode parameter`);
  }
};

/**
 * Create a backup file with timestamp
 * @param {string} filePath - Original file path
 * @returns {Promise<string>} Backup file path
 */
const createBackup = async (filePath) => {
  const parsedPath = path.parse(filePath);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(
    parsedPath.dir,
    `${parsedPath.name}.${timestamp}.backup${parsedPath.ext}`
  );
  
  try {
    await fs.copyFile(filePath, backupPath);
    console.log(chalk.gray(`✓ Backup created: ${path.basename(backupPath)}`));
    return backupPath;
  } catch (error) {
    console.warn(chalk.yellow(`⚠ Could not create backup: ${error.message}`));
    // Create .orig backup as fallback
    const origBackupPath = path.join(
      parsedPath.dir,
      `${parsedPath.name}.orig${parsedPath.ext}`
    );
    await fs.copyFile(filePath, origBackupPath);
    return origBackupPath;
  }
};

/**
 * Apply the edit operation to the content
 * @param {string} originalContent - Original file content
 * @param {Parser.SyntaxNode} targetNode - Node to edit
 * @param {string} action - Edit action to perform
 * @param {string} newCode - New code for replacements/insertions
 * @returns {string} Modified content
 */
const applyEdit = (originalContent, targetNode, action, newCode = '') => {
  const { startIndex, endIndex } = targetNode;
  const before = originalContent.slice(0, startIndex);
  const after = originalContent.slice(endIndex);
  const original = originalContent.slice(startIndex, endIndex);
  
  switch (action.toUpperCase()) {
    case EDIT_ACTIONS.REPLACE:
      return `${before}${newCode}${after}`;
    case EDIT_ACTIONS.INSERT_AFTER:
      return `${before}${original}${newCode}${after}`;
    case EDIT_ACTIONS.INSERT_BEFORE:
      return `${before}${newCode}${original}${after}`;
    case EDIT_ACTIONS.DELETE:
      return `${before}${after}`;
    default:
      throw new Error(`Unsupported action: ${action}`);
  }
};

/**
 * Enhanced edit-code command handler with version tracking and improved template literal handling
 * @param {string} directory - Working directory
 * @param {string} relativePath - Relative path to file
 * @param {string} action - Edit action (REPLACE, INSERT_AFTER, INSERT_BEFORE, DELETE)
 * @param {string} targetCode - Code snippet to find and edit
 * @param {string} newCode - New code for replacements/insertions
 * @param {string} language - Programming language (auto-detected if not provided)
 * @param {string} sourceType - Source type for parser (module/script)
 * @param {object} options - Edit options
 * @returns {Promise<boolean>} Success status
 */
export const handleEditCodeCommand = async (
  directory,
  relativePath,
  action,
  targetCode,
  newCode = '',
  language = null,
  sourceType = 'module',
  options = {}
) => {
  const startTime = Date.now();
  
  try {
    // Input validation and sanitization
    validateEditParameters(action, targetCode, newCode);
    
    const absolutePath = path.resolve(directory, relativePath);
    const detectedLanguage = language || detectLanguageFromPath(relativePath);
    
    // Conservative sanitization that preserves JavaScript constructs
    const sanitizedTargetCode = sanitizeCliInput(targetCode);
    const sanitizedNewCode = newCode ? sanitizeCliInput(newCode) : '';
    
    // Validate code integrity and warn about potential issues
    const targetValidation = validateCodeIntegrity(sanitizedTargetCode, detectedLanguage);
    const newCodeValidation = newCode ? validateCodeIntegrity(sanitizedNewCode, detectedLanguage) : { warnings: [] };
    
    // Display warnings but continue with operation
    [...targetValidation.warnings, ...newCodeValidation.warnings].forEach(warning => {
      console.warn(chalk.yellow(`⚠ ${warning}`));
    });
    
    console.log(chalk.blue(`🔧 Edit Code with Version Tracking: ${relativePath} (${detectedLanguage})`));
    console.log(chalk.gray(`   Action: ${action.toUpperCase()}`));
    
    // Check file exists and is readable
    try {
      await fs.access(absolutePath, fs.constants.R_OK | fs.constants.W_OK);
    } catch (error) {
      throw new Error(`Cannot access file: ${relativePath}. ${error.message}`);
    }
    
    // Read original content for version tracking
    const originalContent = await fs.readFile(absolutePath, 'utf8');
    
    // Create version before editing
    let versionInfo = null;
    if (!options.skipVersioning) {
      console.log(chalk.blue('📦 Creating version backup...'));
      try {
        versionInfo = await createVersion(
          directory, 
          relativePath, 
          originalContent, 
          'edit-code', 
          {
            author: options.author || 'system',
            message: options.message || `Pre-edit backup (${action})`,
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
    
    // Initialize parser with language support
    const parser = new Parser();
    const languageLoader = LANGUAGE_REGISTRY[detectedLanguage];
    
    if (!languageLoader) {
      throw new Error(`Unsupported language: ${detectedLanguage}. Supported: ${Object.keys(LANGUAGE_REGISTRY).join(', ')}`);
    }
    
    const languageModule = await languageLoader();
    parser.setLanguage(languageModule);
    
    console.log(chalk.gray(`   Parser: ${languageModule.name || detectedLanguage}`));
    
    // Parse target code to create fingerprint
    const targetTree = parser.parse(sanitizedTargetCode);
    if (targetTree.rootNode.hasError()) {
      console.warn(chalk.yellow('⚠ Target code contains syntax errors, but proceeding with search'));
    }
    
    // Find the most appropriate node from target code
    const targetNodeTypes = TARGET_NODE_TYPES[detectedLanguage] || TARGET_NODE_TYPES.javascript;
    const targetNodes = targetTree.rootNode.descendantsOfType(targetNodeTypes);
    
    if (targetNodes.length === 0) {
      // Fallback to using the entire root node if no specific nodes found
      console.warn(chalk.yellow(`⚠ No specific AST nodes found, using entire target code block`));
      const targetFingerprint = createStructuralFingerprint(targetTree.rootNode);
    } else {
      // Use the first significant node for fingerprinting
      var targetFingerprint = createStructuralFingerprint(targetNodes[0]);
    }
    
    // Parse the main file
    const mainTree = parser.parse(originalContent);
    
    if (mainTree.rootNode.hasError()) {
      console.warn(chalk.yellow('⚠ File contains syntax errors but proceeding with edit'));
    }
    
    // Find matching node using enhanced search
    console.log(chalk.gray('   Searching for target code...'));
    const targetNodeForEdit = await findMatchingNodeEnhanced(
      mainTree.rootNode, 
      targetFingerprint, 
      detectedLanguage
    );
    
    if (!targetNodeForEdit) {
      throw new Error(`Could not locate target code in ${relativePath}. The code structure may have changed or the target code may not exist.`);
    }
    
    console.log(chalk.gray(`   ✓ Found target at line ${targetNodeForEdit.startPosition.row + 1}`));
    
    // Create legacy backup before editing (for compatibility)
    await createBackup(absolutePath);
    
    // Apply the edit
    const modifiedContent = applyEdit(originalContent, targetNodeForEdit, action, sanitizedNewCode);
    
    // Format with Prettier if available, but be more careful about parser selection
    let finalContent = modifiedContent;
    try {
      console.log(chalk.gray('   Formatting with Prettier...'));
      
      // More conservative Prettier options to preserve formatting
      const prettierOptions = {
        filepath: absolutePath,
        parser: getParserForLanguage(detectedLanguage, sourceType),
        // Preserve original formatting where possible
        printWidth: 100,
        tabWidth: 2,
        useTabs: false,
        semi: true,
        singleQuote: true,
        quoteProps: 'as-needed',
        trailingComma: 'es5',
        bracketSpacing: true,
        arrowParens: 'avoid'
      };
      
      finalContent = await prettier.format(modifiedContent, prettierOptions);
      console.log(chalk.gray('   ✓ Code formatted'));
    } catch (prettierError) {
      console.warn(chalk.yellow(`⚠ Prettier formatting failed: ${prettierError.message}`));
      console.warn(chalk.yellow('   Proceeding with unformatted code'));
      // Use the modified content without formatting
      finalContent = modifiedContent;
    }
    
    // Write the final content
    await fs.writeFile(absolutePath, finalContent, 'utf8');
    
    const duration = Date.now() - startTime;
    console.log(chalk.green.bold(`✅ Successfully edited ${relativePath} (${duration}ms)`));
    
    if (versionInfo && versionInfo.success) {
      console.log(chalk.gray(`   Version: ${versionInfo.version} (${versionInfo.totalVersions} total)`));
    }
    
    return true;
    
  } catch (error) {
    console.error(chalk.red.bold(`❌ Edit failed: ${error.message}`));
    
    // Log additional context for debugging
    if (process.env.DEBUG) {
      console.error(chalk.red(error.stack));
    }
    
    return false;
  }
};

/**
 * Get appropriate Prettier parser for language and source type
 * @param {string} language - Programming language
 * @param {string} sourceType - Source type (module/script)
 * @returns {string|undefined} Prettier parser name
 */
const getParserForLanguage = (language, sourceType) => {
  const parserMap = {
    javascript: 'babel',
    jsx: 'babel',
    typescript: 'typescript',
    tsx: 'typescript',
    json: 'json',
    yaml: 'yaml',
    yml: 'yaml'
  };
  
  return parserMap[language];
};

// Export additional utilities for testing and external use
export {
  LANGUAGE_REGISTRY,
  EDIT_ACTIONS,
  TARGET_NODE_TYPES,
  createStructuralFingerprint,
  sanitizeCliInput,
  validateCodeIntegrity,
  detectLanguageFromPath,
  validateEditParameters
};