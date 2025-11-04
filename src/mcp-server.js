#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Enhanced MCP-compliant server for Prolix code analysis and manipulation
 * with comprehensive edit_code support and improved error handling
 * 
 * FIXED: Direct push handler to prevent template literal corruption
 */
class ProlixMCPServer {
  constructor(workingDirectory = process.cwd()) {
    this.workingDirectory = path.resolve(workingDirectory);
    this.server = new Server(
      {
        name: 'prolix-mcp-server',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    this.setupToolHandlers();
  }

  /**
   * Sets the working directory for all subsequent operations with validation
   */
  async setWorkingDirectory(newDirectory) {
    const resolvedPath = path.resolve(newDirectory);
    
    try {
      // Verify the directory exists and is accessible
      const stats = await fs.stat(resolvedPath);
      if (!stats.isDirectory()) {
        throw new Error(`Path is not a directory: ${resolvedPath}`);
      }
      
      this.workingDirectory = resolvedPath;
      return resolvedPath;
    } catch (error) {
      throw new Error(`Cannot access directory: ${resolvedPath} - ${error.message}`);
    }
  }

  setupToolHandlers() {
    // List available tools with enhanced edit_code definition
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: [
          {
            name: 'set_directory',
            description: 'Sets the working directory for all subsequent operations. Use this when you want to work with a different project or directory.',
            inputSchema: {
              type: 'object',
              properties: {
                directory: {
                  type: 'string',
                  description: 'The absolute or relative path to the directory you want to work with.',
                },
              },
              required: ['directory'],
              additionalProperties: false,
            },
          },
          {
            name: 'get_current_directory',
            description: 'Returns the current working directory that all operations are performed relative to.',
            inputSchema: {
              type: 'object',
              properties: {},
              additionalProperties: false,
            },
          },
          {
            name: 'list_directory',
            description: 'Lists the contents of the current working directory or a specified subdirectory. Not to be confused with the `tree` command, which will give you the current code-base and its path.',
            inputSchema: {
              type: 'object',
              properties: {
                subdirectory: {
                  type: 'string',
                  description: 'Optional subdirectory to list (relative to current working directory).',
                },
                show_hidden: {
                  type: 'boolean',
                  description: 'Whether to show hidden files (starting with .)',
                  default: false,
                },
              },
              additionalProperties: false,
            },
          },
          {
            name: 'tree',
            description: 'Displays the current code structure as a Markdown tree. Useful for getting a high-level overview of the project and what does what.',
            inputSchema: {
              type: 'object',
              properties: {},
              additionalProperties: false,
            },
          },
          {
            name: 'pull',
            description: 'Reads and outputs the raw text contents of one or more files from disk. Use this to get the actual code.',
            inputSchema: {
              type: 'object',
              properties: {
                files: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'An array of relative file paths to read.',
                },
              },
              required: ['files'],
              additionalProperties: false,
            },
          },
          {
            name: 'push',
            description: 'Writes content to a specific file, creating a backup of the original first. Use this to modify or create files.',
            inputSchema: {
              type: 'object',
              properties: {
                file: {
                  type: 'string',
                  description: 'The relative path of the file to write to.',
                },
                content: {
                  type: 'string',
                  description: 'The new content to write to the file.',
                },
                // Enhanced push options for better control
                force: {
                  type: 'boolean',
                  description: 'Force push even if content validation fails.',
                  default: false,
                },
                skip_formatting: {
                  type: 'boolean',
                  description: 'Skip Prettier formatting for this push.',
                  default: false,
                },
                skip_backup: {
                  type: 'boolean',
                  description: 'Skip creating backup before push.',
                  default: false,
                },
                author: {
                  type: 'string',
                  description: 'Author name for version tracking.',
                  default: 'mcp-user'
                },
                message: {
                  type: 'string',
                  description: 'Commit message for version tracking.',
                  default: 'MCP push operation'
                }
              },
              required: ['file', 'content'],
              additionalProperties: false,
            },
          },
          {
            name: 'search',
            description: 'Searches for a specific string or query across all files in the codebase and returns the matching lines.',
            inputSchema: {
              type: 'object',
              properties: {
                query: {
                  type: 'string',
                  description: 'The string or regular expression to search for.',
                },
              },
              required: ['query'],
              additionalProperties: false,
            },
          },
          {
            name: 'revert',
            description: 'Reverts a file to its versioned backup with depth support. Can revert to specific versions or list version history.',
            inputSchema: {
              type: 'object',
              properties: {
                file: {
                  type: 'string',
                  description: 'The relative path of the file to revert.',
                },
                depth: {
                  type: ['number', 'string'],
                  description: 'Version depth (1=most recent, 2=second most recent, etc.) or "list" to show versions.',
                  default: 1
                },
                interactive: {
                  type: 'boolean',
                  description: 'Prompt for confirmation before reverting.',
                  default: false
                },
                force: {
                  type: 'boolean',
                  description: 'Skip confirmation prompts.',
                  default: false
                },
                migrate: {
                  type: 'boolean',
                  description: 'Migrate legacy .orig backups to version system.',
                  default: false
                },
                skip_backup: {
                  type: 'boolean',
                  description: 'Skip creating backup of current file before revert.',
                  default: false
                },
                author: {
                  type: 'string',
                  description: 'Author name for the revert operation.'
                }
              },
              required: ['file'],
              additionalProperties: false,
            },
          },
          {
            name: 'reanalyze',
            description: 'Uses an LLM to re-analyze a file or directory and update its summary in the cache. Useful if a file has been changed or lacks a good summary.',
            inputSchema: {
              type: 'object',
              properties: {
                target: {
                  type: 'string',
                  description: 'The file or directory to analyze. Defaults to the project root.',
                },
                batch: {
                  type: 'boolean',
                  description: 'Set to true to analyze all files in a single batch request.',
                  default: false,
                },
                new_only: {
                  type: 'boolean', 
                  description: 'Set to true to only analyze files with placeholder content (newly cached files).',
                  default: false,
                },
              },
              additionalProperties: false,
            },
          },
          {
            name: 'add_dependency',
            description: 'Adds an npm dependency to the project by running npm install.',
            inputSchema: {
              type: 'object',
              properties: {
                package_name: {
                  type: 'string',
                  description: 'The name of the package to install.',
                },
                is_dev: {
                  type: 'boolean',
                  description: 'Set to true to install as a dev dependency (--save-dev).',
                  default: false,
                },
              },
              required: ['package_name'],
              additionalProperties: false,
            },
          },
          {
            name: 'remove_dependency',
            description: 'Removes an npm dependency from the project.',
            inputSchema: {
              type: 'object',
              properties: {
                package_name: {
                  type: 'string',
                  description: 'The name of the package to remove.',
                },
              },
              required: ['package_name'],
              additionalProperties: false,
            },
          },
          {
            name: 'cleanup_versions',
            description: 'Clean up old version backups to free space. Can target specific files or clean entire project.',
            inputSchema: {
              type: 'object',
              properties: {
                file: {
                  type: 'string',
                  description: 'Specific file to clean (cleans all files if not specified).'
                },
                keep: {
                  type: 'number',
                  description: 'Number of versions to keep per file.',
                  default: 10
                },
                older_than: {
                  type: 'number',
                  description: 'Remove versions older than N days.'
                },
                dry_run: {
                  type: 'boolean',
                  description: 'Show what would be deleted without actually deleting.',
                  default: false
                },
                verbose: {
                  type: 'boolean',
                  description: 'Show detailed cleanup results.',
                  default: false
                }
              },
              additionalProperties: false,
            },
          },
          {
            name: "edit_code",
            description: 'Performs a precise, structural edit on a code file using its AST. This is preferred over push for small- to medium-sized changes.',
            inputSchema: {
              type: 'object',
              properties: {
                file: {
                  type: 'string',
                  description: 'The relative path of the file to edit.',
                },
                action: {
                  type: 'string',
                  enum: ['REPLACE', 'INSERT_AFTER', 'INSERT_BEFORE', 'DELETE'],
                  description: 'The type of edit operation to perform.',
                },
                target_code: {
                  type: 'string',
                  description: 'Code snippet to find for the operation.',
                },
                new_code: {
                  type: 'string',
                  description: 'New code for insert/replace operations.',
                },
                language: {
                  type: 'string',
                  description: 'Programming language (js, ts, go, cpp, etc.)',
                  enum: ['js', 'javascript', 'ts', 'typescript', 'tsx', 'jsx', 'go', 'cpp', 'c', 'csharp', 'cs', 'lua', 'php', 'json', 'yaml', 'yml']
                },
                source_type: {
                  type: 'string',
                  enum: ['module', 'script'],
                  default: 'module',
                  description: 'The source type for the parser.',
                },
              },
              required: ['file', 'action', 'target_code'],
              additionalProperties: false,
            },
          },
        ],
      };
    });

    // Handle tool calls with enhanced error handling
    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      try {
        switch (name) {
          case 'set_directory':
            return await this.handleSetDirectory(args.directory);
          case 'get_current_directory':
            return await this.handleGetCurrentDirectory();
          case 'list_directory':
            return await this.handleListDirectory(args.subdirectory, args.show_hidden);
          case 'tree':
            return await this.handleTree();
          case 'pull':
            return await this.handlePull(args.files);
          case 'push':
            return await this.handlePush(args.file, args.content, args);
          case 'search':
            return await this.handleSearch(args.query);
          case 'revert':
            return await this.handleRevert(args.file, args.depth, args);
          case 'cleanup_versions':
            return await this.handleVersionCleanup(args.file, args);
          case 'reanalyze':
            return await this.handleReanalyze(args.target, args.batch, args.new_only);
          case 'add_dependency':
            return await this.handleAddDependency(args.package_name, args.is_dev);
          case 'remove_dependency':
            return await this.handleRemoveDependency(args.package_name);
          case 'edit_code':
            return await this.handleEditCode(
              args.file,
              args.action,
              args.target_code,
              args.new_code,
              args.language,
              args.source_type
            );
          default:
            throw new McpError(
              ErrorCode.MethodNotFound,
              `Unknown tool: ${name}`
            );
        }
      } catch (error) {
        // Enhanced error reporting with more context
        const errorMessage = error instanceof McpError 
          ? error.message 
          : `Error executing tool ${name}: ${error.message}`;
          
        console.error(`[MCP Server] ${errorMessage}`);
        
        throw new McpError(
          error instanceof McpError ? error.code : ErrorCode.InternalError,
          errorMessage
        );
      }
    });
  }

  /**
   * Execute a CLI command using the existing command handlers with enhanced error handling
   * NOTE: This is used for commands that don't handle sensitive content like file contents
   */
  async executeCommand(command, ...args) {
    const mainScript = path.join(__dirname, 'main.js');
    const cmdArgs = args.filter(arg => arg !== undefined && arg !== null);
    
    // Properly escape arguments for safe shell execution
    const escapedArgs = cmdArgs.map(arg => {
      const stringArg = String(arg);
      if (stringArg.includes(' ') || stringArg.includes('"') || stringArg.includes("'")) {
        return `"${stringArg.replace(/"/g, '\\"')}"`;
      }
      return stringArg;
    });

    const commandString = `node "${mainScript}" --dir "${this.workingDirectory}" ${command} ${escapedArgs.join(' ')}`;
    
    try {
      const { stdout, stderr } = await execAsync(commandString, {
        maxBuffer: 1024 * 1024 * 10, // 10MB buffer for large outputs
        timeout: 60000 // 60 second timeout for long operations
      });
      
      if (stderr && stderr.trim()) {
        console.warn(`[MCP Server] Command warning: ${stderr.trim()}`);
      }
      
      return stdout || `Command ${command} executed successfully`;
    } catch (error) {
      throw new Error(`Command failed: ${error.message}`);
    }
  }

  /**
   * Enhanced directory management handlers
   */
  async handleSetDirectory(directory) {
    if (!directory) {
      throw new Error('Directory path is required');
    }
    
    try {
      const newPath = await this.setWorkingDirectory(directory);
      return {
        content: [
          {
            type: 'text',
            text: `✅ Successfully changed working directory to: ${newPath}\n\nYou can now use all other tools (tree, pull, push, etc.) relative to this directory.`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to change directory: ${error.message}`);
    }
  }

  async handleGetCurrentDirectory() {
    return {
      content: [
        {
          type: 'text',
          text: `📁 Current working directory: ${this.workingDirectory}`,
        },
      ],
    };
  }

  async handleListDirectory(subdirectory, showHidden = false) {
    try {
      const targetDir = subdirectory 
        ? path.join(this.workingDirectory, subdirectory)
        : this.workingDirectory;
      
      const entries = await fs.readdir(targetDir, { withFileTypes: true });
      
      const filteredEntries = showHidden 
        ? entries 
        : entries.filter(entry => !entry.name.startsWith('.'));
      
      const directories = filteredEntries
        .filter(entry => entry.isDirectory())
        .map(entry => `📁 ${entry.name}/`)
        .sort();
      
      const files = filteredEntries
        .filter(entry => entry.isFile())
        .map(entry => `📄 ${entry.name}`)
        .sort();
      
      const listing = [...directories, ...files];
      
      const relativePath = subdirectory || '.';
      const fullPath = targetDir;
      
      return {
        content: [
          {
            type: 'text',
            text: `📂 Directory listing for: ${relativePath}\nFull path: ${fullPath}\n\n${listing.join('\n') || '(empty directory)'}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to list directory: ${error.message}`);
    }
  }

  /**
   * Standard tool handlers using CLI command execution (for non-content operations)
   */
  async handleTree() {
    const result = await this.executeCommand('tree');
    return {
      content: [
        {
          type: 'text',
          text: result,
        },
      ],
    };
  }

  async handlePull(files) {
    if (!Array.isArray(files) || files.length === 0) {
      throw new Error('Files array is required and must not be empty');
    }
    
    const result = await this.executeCommand('pull', ...files);
    return {
      content: [
        {
          type: 'text',
          text: result,
        },
      ],
    };
  }

  /**
   * FIXED: Enhanced push handler that directly calls the push command
   * instead of using shell execution to prevent template literal corruption
   */
  async handlePush(file, content, options = {}) {
    if (!file || content === undefined) {
      throw new Error('File path and content are required');
    }
    
    try {
      // Import the enhanced push command directly to avoid shell execution issues
      const { handleEnhancedPushCommand } = await import("./commands/push.js");
      
      // Build push options from the provided parameters
      const pushOptions = {
        force: options.force || false,
        skipFormatting: options.skip_formatting || false,
        skipLegacyBackup: options.skip_backup || false,
        author: options.author || 'mcp-user',
        message: options.message || 'MCP push operation',
        // Additional safety options to ensure content integrity
        requireVersioning: false, // Don't fail if versioning fails
        skipVersioning: false     // But do attempt versioning
      };
      
      console.error(`[MCP Server] Pushing content to ${file} (${Buffer.byteLength(content, 'utf8')} bytes)`);
      
      const success = await handleEnhancedPushCommand(
        this.workingDirectory,
        file,
        content,
        pushOptions
      );
      
      if (success) {
        const sizeKB = Math.round(Buffer.byteLength(content, 'utf8') / 1024 * 100) / 100;
        return {
          content: [
            {
              type: 'text',
              text: `✅ Successfully pushed content to ${file} (${sizeKB}KB)`,
            },
          ],
        };
      } else {
        throw new Error(`Push operation failed for ${file}`);
      }
      
    } catch (error) {
      console.error(`[MCP Server] Push failed: ${error.message}`);
      throw new Error(`Push operation failed: ${error.message}`);
    }
  }

  async handleSearch(query) {
    if (!query) {
      throw new Error('Search query is required');
    }
    
    const result = await this.executeCommand('search', query);
    return {
      content: [
        {
          type: 'text',
          text: result,
        },
      ],
    };
  }

  /**
   * Enhanced revert handler with version depth support
   */
  async handleRevert(file, depth = 1, options = {}) {
    if (!file) {
      throw new Error('File path is required');
    }
    
    try {
      // Import the enhanced revert command directly for better performance and parameter handling
      const { handleRevertCommand } = await import("./commands/revert.js");
      
      const revertOptions = {
        list: options.list || false,
        interactive: options.interactive || false,
        force: options.force || false,
        migrate: options.migrate || false,
        skipBackup: options.skip_backup || false,
        author: options.author || 'mcp-user'
      };
      
      const success = await handleRevertCommand(this.workingDirectory, file, depth, revertOptions);
      
      if (success) {
        return {
          content: [
            {
              type: 'text',
              text: `✅ Successfully reverted ${file}${depth !== 1 ? ` to version depth ${depth}` : ''}`,
            },
          ],
        };
      } else {
        throw new Error(`Revert operation failed for ${file}`);
      }
    } catch (error) {
      throw new Error(`Revert operation failed: ${error.message}`);
    }
  }

  /**
   * Updated reanalyze handler that calls the command directly with options object
   */
  async handleReanalyze(target = '', batch = false, newOnly = false) {
    try {
      // Import the reanalyze command directly for better performance and parameter handling
      const { handleReanalyzeCommand } = await import("./commands/reanalyze.js");
      
      const options = {
        batch,
        newOnly
      };
      
      await handleReanalyzeCommand(this.workingDirectory, target, options);
      
      return {
        content: [
          {
            type: 'text',
            text: `✅ Successfully completed reanalysis${target ? ` for ${target}` : ''}${batch ? ' (batch mode)' : ''}${newOnly ? ' (new files only)' : ''}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Reanalysis failed: ${error.message}`);
    }
  }

  async handleAddDependency(packageName, isDev = false) {
    if (!packageName) {
      throw new Error('Package name is required');
    }
    
    const args = [packageName];
    if (isDev) args.push('--dev');
    
    const result = await this.executeCommand('add-dependency', ...args);
    return {
      content: [
        {
          type: 'text',
          text: result || `Successfully added dependency: ${packageName}`,
        },
      ],
    };
  }

  async handleRemoveDependency(packageName) {
    if (!packageName) {
      throw new Error('Package name is required');
    }
    
    const result = await this.executeCommand('remove-dependency', packageName);
    return {
      content: [
        {
          type: 'text',
          text: result || `Successfully removed dependency: ${packageName}`,
        },
      ],
    };
  }

  /**
   * Version cleanup handler
   */
  async handleVersionCleanup(file = null, options = {}) {
    try {
      // Import the cleanup command directly
      const { handleVersionCleanupCommand } = await import("./commands/revert.js");
      
      const cleanupOptions = {
        keep: options.keep || 10,
        olderThan: options.older_than || null,
        dryRun: options.dry_run || false,
        verbose: options.verbose || false
      };
      
      const success = await handleVersionCleanupCommand(this.workingDirectory, file, cleanupOptions);
      
      if (success) {
        return {
          content: [
            {
              type: 'text',
              text: `✅ Version cleanup completed${file ? ` for ${file}` : ' (all files)'}`,
            },
          ],
        };
      } else {
        throw new Error('Version cleanup failed');
      }
    } catch (error) {
      throw new Error(`Version cleanup failed: ${error.message}`);
    }
  }

  async handleEditCode(file, action, targetCode, newCode, language, sourceType = 'module') {
    if (!file || !action || !targetCode) {
      throw new Error('File, action, and target_code are required');
    }
    
    try {
      // Import the enhanced edit command directly for better performance and error handling
      const { handleEditCodeCommand } = await import("./commands/edit-code.js");
      
      const success = await handleEditCodeCommand(
        this.workingDirectory,
        file,
        action,
        targetCode,
        newCode,
        language,
        sourceType
      );

      if (success) {
        return {
          content: [
            {
              type: 'text',
              text: `✅ Successfully performed ${action.toUpperCase()} operation on ${file}`,
            },
          ],
        };
      } else {
        throw new Error(`Edit operation failed for ${file}`);
      }
    } catch (error) {
      throw new Error(`Edit operation failed: ${error.message}`);
    }
  }

  /**
   * Start the MCP server with enhanced logging
   */
  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    
    console.error('🚀 Prolix MCP Server running on stdio');
    console.error(`📁 Working directory: ${this.workingDirectory}`);
    console.error('🔧 Ready to handle tool requests...');
    console.error('🛠️  Enhanced push handler: Direct content processing (fixes template literal issues)');
  }
}

// Enhanced startup with better error handling and configuration
const parseCommandLineArgs = () => {
  const args = process.argv.slice(2);
  const dirIndex = args.indexOf('--dir');
  
  return {
    workingDirectory: dirIndex !== -1 && args[dirIndex + 1] 
      ? args[dirIndex + 1] 
      : process.cwd(),
    debug: args.includes('--debug')
  };
};

// Handle graceful shutdown
const setupGracefulShutdown = (server) => {
  const shutdown = (signal) => {
    console.error(`\n📤 Received ${signal}, shutting down MCP server gracefully...`);
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  
  // Handle uncaught exceptions
  process.on('uncaughtException', (error) => {
    console.error('❌ Uncaught exception:', error);
    process.exit(1);
  });

  process.on('unhandledRejection', (reason, promise) => {
    console.error('❌ Unhandled rejection at:', promise, 'reason:', reason);
    process.exit(1);
  });
};

// Start the server with enhanced error handling
try {
  const { workingDirectory, debug } = parseCommandLineArgs();
  
  if (debug) {
    console.error('🐛 Debug mode enabled');
    process.env.DEBUG = 'true';
  }
  
  const server = new ProlixMCPServer(workingDirectory);
  setupGracefulShutdown(server);
  
  server.run().catch((error) => {
    console.error('❌ Failed to start MCP server:', error.message);
    if (debug) {
      console.error(error.stack);
    }
    process.exit(1);
  });
  
} catch (error) {
  console.error('❌ Server initialization failed:', error.message);
  process.exit(1);
}