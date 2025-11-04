import express from "express";
import chalk from "chalk";
import { exec } from "child_process";
import path from "path";
import { promisify } from "util";
import fs from "fs/promises";

const execAsync = promisify(exec);
const PORT = 3434; // A common port for these tools

/**
 * Enhanced tool definitions with comprehensive edit_code support and updated reanalyze
 */
const toolDefinitions = {
  tools: [
    {
      name: "set_directory",
      description:
        "Sets the working directory for all subsequent operations. Use this when you want to work with a different project or directory.",
      input_schema: {
        type: "object",
        properties: {
          directory: {
            type: "string",
            description:
              "The absolute or relative path to the directory you want to work with.",
          },
        },
        required: ["directory"],
        additionalProperties: false,
      },
    },
    {
      name: "get_current_directory",
      description:
        "Returns the current working directory that all operations are performed relative to.",
      input_schema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
    {
      name: "list_directory",
      description:
        "Lists the contents of the current working directory or a specified subdirectory.",
      input_schema: {
        type: "object",
        properties: {
          subdirectory: {
            type: "string",
            description:
              "Optional subdirectory to list (relative to current working directory).",
          },
          show_hidden: {
            type: "boolean",
            description: "Whether to show hidden files (starting with .)",
            default: false,
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: "tree",
      description:
        "Displays the cached code structure as a Markdown tree. Useful for getting a high-level overview of the project.",
      input_schema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
    {
      name: "pull",
      description:
        "Reads and outputs the raw text contents of one or more files from disk. Use this to get the actual code.",
      input_schema: {
        type: "object",
        properties: {
          files: {
            type: "array",
            items: { type: "string" },
            description: "An array of relative file paths to read.",
          },
        },
        required: ["files"],
        additionalProperties: false,
      },
    },
    {
      name: "push",
      description:
        "Writes content to a specific file, creating a backup of the original first. Use this to modify or create files.",
      input_schema: {
        type: "object",
        properties: {
          file: {
            type: "string",
            description: "The relative path of the file to write to.",
          },
          content: {
            type: "string",
            description: "The new content to write to the file.",
          },
        },
        required: ["file", "content"],
        additionalProperties: false,
      },
    },
    {
      name: "search",
      description:
        "Searches for a specific string or query across all files in the codebase and returns the matching lines.",
      input_schema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "The string or regular expression to search for.",
          },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
    {
      name: "revert",
      description:
        "Reverts a file to its versioned backup with depth support. Can revert to specific versions or list version history.",
      input_schema: {
        type: "object",
        properties: {
          file: {
            type: "string",
            description: "The relative path of the file to revert.",
          },
          depth: {
            type: ["number", "string"],
            description:
              "Version depth (1=most recent, 2=second most recent, etc.) or 'list' to show versions.",
            default: 1,
          },
          interactive: {
            type: "boolean",
            description: "Prompt for confirmation before reverting.",
            default: false,
          },
          force: {
            type: "boolean",
            description: "Skip confirmation prompts.",
            default: false,
          },
          migrate: {
            type: "boolean",
            description: "Migrate legacy .orig backups to version system.",
            default: false,
          },
          skip_backup: {
            type: "boolean",
            description: "Skip creating backup of current file before revert.",
            default: false,
          },
          author: {
            type: "string",
            description: "Author name for the revert operation.",
          },
        },
        required: ["file"],
        additionalProperties: false,
      },
    },
    {
      name: "cleanup_versions",
      description:
        "Clean up old version backups to free space. Can target specific files or clean entire project.",
      input_schema: {
        type: "object",
        properties: {
          file: {
            type: "string",
            description:
              "Specific file to clean (cleans all files if not specified).",
          },
          keep: {
            type: "number",
            description: "Number of versions to keep per file.",
            default: 10,
          },
          older_than: {
            type: "number",
            description: "Remove versions older than N days.",
          },
          dry_run: {
            type: "boolean",
            description:
              "Show what would be deleted without actually deleting.",
            default: false,
          },
          verbose: {
            type: "boolean",
            description: "Show detailed cleanup results.",
            default: false,
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: "reanalyze",
      description:
        "Uses an LLM to re-analyze a file or directory and update its summary in the cache. Useful if a file has been changed or lacks a good summary.",
      input_schema: {
        type: "object",
        properties: {
          target: {
            type: "string",
            description:
              "The file or directory to analyze. Defaults to the project root.",
          },
          batch: {
            type: "boolean",
            description:
              "Set to true to analyze all files in a single batch request (more efficient but higher token cost).",
            default: false,
          },
          new_only: {
            type: "boolean",
            description:
              "Set to true to only analyze files with placeholder content (newly cached files).",
            default: false,
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: "add_dependency",
      description:
        "Adds an npm dependency to the project by running npm install.",
      input_schema: {
        type: "object",
        properties: {
          package_name: {
            type: "string",
            description: "The name of the package to install.",
          },
          is_dev: {
            type: "boolean",
            description:
              "Set to true to install as a dev dependency (--save-dev).",
            default: false,
          },
        },
        required: ["package_name"],
        additionalProperties: false,
      },
    },
    {
      name: "remove_dependency",
      description: "Removes an npm dependency from the project.",
      input_schema: {
        type: "object",
        properties: {
          package_name: {
            type: "string",
            description: "The name of the package to remove.",
          },
        },
        required: ["package_name"],
        additionalProperties: false,
      },
    },
    {
      name: "edit_code",
      description:
        "Performs a precise, structural edit on a code file using its AST. This is preferred over push for small changes.",
      input_schema: {
        type: "object",
        properties: {
          file: {
            type: "string",
            description: "The relative path of the file to edit.",
          },
          action: {
            type: "string",
            enum: ["REPLACE", "INSERT_AFTER", "INSERT_BEFORE", "DELETE"],
            description: "The type of edit operation to perform.",
          },
          target_code: {
            type: "string",
            description: "Code snippet to find for the operation.",
          },
          new_code: {
            type: "string",
            description: "New code for insert/replace operations.",
          },
          language: {
            type: "string",
            description: "Programming language (js, ts, go, cpp, etc.)",
            enum: [
              "js",
              "javascript",
              "ts",
              "typescript",
              "tsx",
              "jsx",
              "go",
              "cpp",
              "c",
              "csharp",
              "cs",
              "lua",
              "php",
              "json",
              "yaml",
              "yml",
            ],
          },
          source_type: {
            type: "string",
            enum: ["module", "script"],
            default: "module",
            description: "The source type for the parser.",
          },
        },
        required: ["file", "action", "target_code"],
        additionalProperties: false,
      },
    },
  ],
};

/**
 * Enhanced server class with better error handling and execution management
 */
class ProlixExpressServer {
  constructor(directory) {
    this.directory = path.resolve(directory);
    this.app = express();
    this.setupMiddleware();
    this.setupRoutes();
  }

  setupMiddleware() {
    this.app.use(express.json({ limit: "10mb" }));
    this.app.use(express.urlencoded({ extended: true, limit: "10mb" }));

    // CORS support for client applications
    this.app.use((req, res, next) => {
      res.header("Access-Control-Allow-Origin", "*");
      res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
      if (req.method === "OPTIONS") {
        res.sendStatus(200);
      } else {
        next();
      }
    });

    // Request logging
    this.app.use((req, res, next) => {
      console.log(
        chalk.gray(`${new Date().toISOString()} ${req.method} ${req.path}`)
      );
      next();
    });
  }

  setupRoutes() {
    // Health check endpoint
    this.app.get("/health", (req, res) => {
      res.json({
        status: "healthy",
        directory: this.directory,
        timestamp: new Date().toISOString(),
      });
    });

    // Tool discovery endpoint
    this.app.get("/tools", (req, res) => {
      console.log(chalk.blue("📋 Tool discovery request received"));
      res.json(toolDefinitions);
    });

    // Enhanced execute endpoint with proper tool handling
    this.app.post("/execute", async (req, res) => {
      try {
        await this.handleToolExecution(req, res);
      } catch (error) {
        console.error(chalk.red(`Execution error: ${error.message}`));
        res.status(500).json({
          error: error.message,
          success: false,
          timestamp: new Date().toISOString(),
        });
      }
    });

    // Error handling middleware
    this.app.use((error, req, res, next) => {
      console.error(chalk.red(`Server error: ${error.message}`));
      res.status(500).json({
        error: "Internal server error",
        success: false,
        timestamp: new Date().toISOString(),
      });
    });
  }

  /**
   * Handle tool execution with enhanced error handling and validation
   */
  async handleToolExecution(req, res) {
    const { tool_name, arguments: args } = req.body;

    if (!tool_name) {
      return res.status(400).json({
        error: "tool_name is required",
        success: false,
      });
    }

    console.log(chalk.yellow(`🔧 Executing: ${tool_name}`));
    console.log(chalk.gray(`   Args: ${JSON.stringify(args, null, 2)}`));

    try {
      let result;

      switch (tool_name) {
        case "set_directory":
          result = await this.handleSetDirectory(args.directory);
          break;

        case "get_current_directory":
          result = await this.handleGetCurrentDirectory();
          break;

        case "list_directory":
          result = await this.handleListDirectory(
            args.subdirectory,
            args.show_hidden
          );
          break;

        case "edit_code":
          result = await this.handleEditCodeExecution(args);
          break;

        case "tree":
          result = await this.executeCliCommand("tree");
          break;

        case "pull":
          if (
            !args.files ||
            !Array.isArray(args.files) ||
            args.files.length === 0
          ) {
            throw new Error(
              "files parameter is required and must be a non-empty array"
            );
          }
          result = await this.executeCliCommand("pull", ...args.files);
          break;

        case "push":
          if (!args.file || args.content === undefined) {
            throw new Error("file and content parameters are required");
          }
          result = await this.executeCliCommand(
            "push",
            args.file,
            args.content
          );
          break;

        case "search":
          if (!args.query) {
            throw new Error("query parameter is required");
          }
          result = await this.executeCliCommand("search", args.query);
          break;

        case "revert":
          if (!args.file) {
            throw new Error("file parameter is required");
          }
          result = await this.executeCliCommand("revert", args.file);
          break;

        case "reanalyze":
          result = await this.handleReanalyzeExecution(args);
          break;

        case "add_dependency":
          if (!args.package_name) {
            throw new Error("package_name parameter is required");
          }
          const addArgs = [args.package_name];
          if (args.is_dev) addArgs.push("--dev");
          result = await this.executeCliCommand("add-dependency", ...addArgs);
          break;

        case "remove_dependency":
          if (!args.package_name) {
            throw new Error("package_name parameter is required");
          }
          result = await this.executeCliCommand(
            "remove-dependency",
            args.package_name
          );
          break;

        default:
          throw new Error(`Unknown tool: ${tool_name}`);
      }

      // Ensure consistent response format
      const response = {
        success: true,
        tool_name,
        timestamp: new Date().toISOString(),
        ...(typeof result === "string" ? { result } : result),
      };

      console.log(chalk.green(`✅ ${tool_name} completed successfully`));
      res.json(response);
    } catch (error) {
      const errorResponse = {
        error: error.message,
        success: false,
        tool_name,
        timestamp: new Date().toISOString(),
      };

      console.error(chalk.red(`❌ ${tool_name} failed: ${error.message}`));
      res.status(500).json(errorResponse);
    }
  }

  /**
   * Handle directory operations directly for better performance
   */
  async handleSetDirectory(directory) {
    if (!directory) {
      throw new Error("Directory path is required");
    }

    const resolvedPath = path.resolve(directory);

    try {
      const stats = await fs.stat(resolvedPath);
      if (!stats.isDirectory()) {
        throw new Error(`Path is not a directory: ${resolvedPath}`);
      }

      this.directory = resolvedPath;
      return {
        result: `Successfully changed working directory to: ${resolvedPath}`,
        directory: resolvedPath,
      };
    } catch (error) {
      throw new Error(
        `Cannot access directory: ${resolvedPath} - ${error.message}`
      );
    }
  }

  async handleGetCurrentDirectory() {
    return {
      result: this.directory,
      directory: this.directory,
    };
  }

  async handleListDirectory(subdirectory, showHidden = false) {
    try {
      const targetDir = subdirectory
        ? path.join(this.directory, subdirectory)
        : this.directory;

      const entries = await fs.readdir(targetDir, { withFileTypes: true });

      const filteredEntries = showHidden
        ? entries
        : entries.filter((entry) => !entry.name.startsWith("."));

      const directories = filteredEntries
        .filter((entry) => entry.isDirectory())
        .map((entry) => `📁 ${entry.name}/`)
        .sort();

      const files = filteredEntries
        .filter((entry) => entry.isFile())
        .map((entry) => `📄 ${entry.name}`)
        .sort();

      const listing = [...directories, ...files];
      const relativePath = subdirectory || ".";

      return {
        result: `Directory listing for: ${relativePath}\n\n${listing.join("\n") || "(empty directory)"}`,
        entries: listing,
        path: relativePath,
        full_path: targetDir,
      };
    } catch (error) {
      throw new Error(`Failed to list directory: ${error.message}`);
    }
  }

  /**
   * Enhanced reanalyze execution with direct command module usage and new options support
   */
  async handleReanalyzeExecution(args) {
    const { target = "", batch = false, new_only = false } = args;

    try {
      // Import the enhanced reanalyze command directly for better performance and parameter handling
      const { handleReanalyzeCommand } = await import(
        "./commands/reanalyze.js"
      );

      const options = {
        batch,
        newOnly: new_only,
      };

      await handleReanalyzeCommand(this.directory, target, options);

      return {
        result: `Successfully completed reanalysis${target ? ` for ${target}` : ""}${batch ? " (batch mode)" : ""}${new_only ? " (new files only)" : ""}`,
        success: true,
        target: target || "all files",
        batch,
        new_only,
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      throw new Error(`Reanalysis failed: ${error.message}`);
    }
  }

  /**
   * Enhanced edit_code execution with direct command module usage
   */
  async handleEditCodeExecution(args) {
    const {
      file,
      action,
      target_code,
      new_code,
      language,
      source_type = "module",
    } = args;

    // Validate required parameters
    if (!file || !action || !target_code) {
      throw new Error("file, action, and target_code parameters are required");
    }

    try {
      // Import the enhanced edit command directly
      const { handleEditCodeCommand } = await import("./commands/edit-code.js");

      const success = await handleEditCodeCommand(
        this.directory,
        file,
        action,
        target_code,
        new_code,
        language,
        source_type
      );

      if (success) {
        return {
          result: `Successfully performed ${action.toUpperCase()} operation on ${file}`,
          success: true,
          action: action.toUpperCase(),
          file: file,
        };
      } else {
        throw new Error(`Edit operation failed for ${file}`);
      }
    } catch (error) {
      throw new Error(`Edit operation failed: ${error.message}`);
    }
  }

  /**
   * Execute CLI commands with proper error handling
   */
  async executeCliCommand(command, ...args) {
    const mainScript = path.resolve("src/main.js");
    const cmdArgs = args.filter((arg) => arg !== undefined && arg !== null);

    // Properly escape arguments for shell execution
    const escapedArgs = cmdArgs.map((arg) => {
      const stringArg = String(arg);
      if (
        stringArg.includes(" ") ||
        stringArg.includes('"') ||
        stringArg.includes("'")
      ) {
        return `"${stringArg.replace(/"/g, '\\"')}"`;
      }
      return stringArg;
    });

    const commandString = `node "${mainScript}" --dir "${this.directory}" ${command} ${escapedArgs.join(" ")}`;

    console.log(
      chalk.gray(`   Executing: ${command} ${escapedArgs.join(" ")}`)
    );

    try {
      const { stdout, stderr } = await execAsync(commandString, {
        maxBuffer: 1024 * 1024 * 10, // 10MB buffer
        timeout: 30000, // 30 second timeout
      });

      if (stderr && stderr.trim()) {
        console.warn(chalk.yellow(`Warning: ${stderr.trim()}`));
      }

      return stdout || `Command ${command} executed successfully`;
    } catch (error) {
      console.error(chalk.red(`Command failed: ${error.message}`));
      throw new Error(`Command execution failed: ${error.message}`);
    }
  }

  /**
   * Start the server with enhanced logging
   */
  listen() {
    return new Promise((resolve, reject) => {
      this.server = this.app.listen(PORT, (error) => {
        if (error) {
          reject(error);
          return;
        }

        console.log(chalk.green.bold("🚀 Prolix MCP Express Server Started!"));
        console.log(chalk.cyan(`📍 Working Directory: ${this.directory}`));
        console.log(chalk.cyan(`🌐 Server URL: http://localhost:${PORT}`));
        console.log(
          chalk.cyan(`🔧 Tool Discovery: http://localhost:${PORT}/tools`)
        );
        console.log(
          chalk.cyan(`⚡ Execute Endpoint: http://localhost:${PORT}/execute`)
        );
        console.log(
          chalk.cyan(`💚 Health Check: http://localhost:${PORT}/health`)
        );
        console.log(
          chalk.gray("📝 Ready to accept tool execution requests...\n")
        );

        resolve();
      });
    });
  }

  /**
   * Gracefully stop the server
   */
  async stop() {
    if (this.server) {
      return new Promise((resolve) => {
        this.server.close(() => {
          console.log(chalk.gray("Server stopped gracefully"));
          resolve();
        });
      });
    }
  }
}

/**
 * Enhanced startServer function with better error handling
 */
export async function startServer(directory) {
  try {
    const server = new ProlixExpressServer(directory);
    await server.listen();

    // Graceful shutdown handling
    process.on("SIGINT", async () => {
      console.log(
        chalk.yellow("\n📤 Received SIGINT, shutting down gracefully...")
      );
      await server.stop();
      process.exit(0);
    });

    process.on("SIGTERM", async () => {
      console.log(
        chalk.yellow("\n📤 Received SIGTERM, shutting down gracefully...")
      );
      await server.stop();
      process.exit(0);
    });

    return server;
  } catch (error) {
    console.error(
      chalk.red.bold(`❌ Failed to start server: ${error.message}`)
    );
    process.exit(1);
  }
}

/**
 * Enhanced Express server configuration for large file handling
 */
const setupEnhancedMiddleware = async (app) => {
  // Increased limits for large content
  app.use(
    express.json({
      limit: "50mb",
      parameterLimit: 50000,
      extended: true,
    })
  );

  app.use(
    express.urlencoded({
      limit: "50mb",
      parameterLimit: 50000,
      extended: true,
    })
  );

  // Compression middleware for large responses
  const compression = await import("compression");
  app.use(compression.default());

  // Request timeout handling
  app.use((req, res, next) => {
    req.setTimeout(300000); // 5 minutes
    res.setTimeout(300000);
    next();
  });

  // Content-length validation
  app.use((req, res, next) => {
    const contentLength = parseInt(req.get("content-length") || "0");
    const maxSize = 50 * 1024 * 1024; // 50MB

    if (contentLength > maxSize) {
      return res.status(413).json({
        error: `Request too large. Maximum size is 50MB, received ${Math.round(contentLength / 1024 / 1024)}MB`,
        success: false,
      });
    }
    next();
  });
};

/**
 * Enhanced push endpoint for the Express server
 */
const handleEnhancedPush = async (args, directory) => {
  const { file, content, options = {} } = args;

  if (!file || content === undefined) {
    throw new Error("File path and content are required");
  }

  try {
    // Import the enhanced push command
    const { handlePushCommand } = await import("./commands/push.js");

    const success = await handlePushCommand(directory, file, content, {
      force: options.force || false,
      skipBackup: options.skipBackup || false,
      skipValidation: options.skipValidation || false,
    });

    if (success) {
      return {
        result: `Successfully pushed content to ${file}`,
        success: true,
        file: file,
        size: Buffer.byteLength(content, "utf8"),
        timestamp: new Date().toISOString(),
      };
    } else {
      throw new Error(`Push operation failed for ${file}`);
    }
  } catch (error) {
    throw new Error(`Push operation failed: ${error.message}`);
  }
};

/**
 * Chunked push endpoint for very large files
 */
const handleChunkedPush = async (args, directory) => {
  const { file, chunks, totalSize, chunkIndex, totalChunks, sessionId } = args;

  if (
    !file ||
    !chunks ||
    chunkIndex === undefined ||
    !totalChunks ||
    !sessionId
  ) {
    throw new Error("Missing required chunked push parameters");
  }

  try {
    const tempDir = path.join(directory, ".temp-uploads");
    await fs.mkdir(tempDir, { recursive: true });

    const chunkFile = path.join(tempDir, `${sessionId}-chunk-${chunkIndex}`);
    await fs.writeFile(chunkFile, chunks, "utf8");

    // Check if all chunks are received
    const expectedChunks = Array.from({ length: totalChunks }, (_, i) => i);
    const receivedChunks = [];

    for (let i = 0; i < totalChunks; i++) {
      const chunkPath = path.join(tempDir, `${sessionId}-chunk-${i}`);
      try {
        await fs.access(chunkPath);
        receivedChunks.push(i);
      } catch {
        // Chunk not yet received
      }
    }

    if (receivedChunks.length === totalChunks) {
      // All chunks received, reassemble file
      let fullContent = "";

      for (let i = 0; i < totalChunks; i++) {
        const chunkPath = path.join(tempDir, `${sessionId}-chunk-${i}`);
        const chunkContent = await fs.readFile(chunkPath, "utf8");
        fullContent += chunkContent;
      }

      // Clean up chunk files
      for (let i = 0; i < totalChunks; i++) {
        const chunkPath = path.join(tempDir, `${sessionId}-chunk-${i}`);
        await fs.unlink(chunkPath).catch(() => {}); // Ignore errors
      }

      // Verify size matches
      const actualSize = Buffer.byteLength(fullContent, "utf8");
      if (actualSize !== totalSize) {
        throw new Error(
          `Size mismatch: expected ${totalSize}, got ${actualSize}`
        );
      }

      // Push the complete file
      const { handlePushCommand } = await import("./commands/push.js");
      const success = await handlePushCommand(directory, file, fullContent);

      if (success) {
        return {
          result: `Successfully pushed chunked content to ${file}`,
          success: true,
          file: file,
          size: actualSize,
          chunks: totalChunks,
          sessionId: sessionId,
          timestamp: new Date().toISOString(),
        };
      } else {
        throw new Error(`Chunked push failed for ${file}`);
      }
    } else {
      // Still waiting for more chunks
      return {
        result: `Chunk ${chunkIndex + 1}/${totalChunks} received for ${file}`,
        success: true,
        chunksReceived: receivedChunks.length,
        chunksTotal: totalChunks,
        sessionId: sessionId,
        waiting: true,
      };
    }
  } catch (error) {
    throw new Error(`Chunked push failed: ${error.message}`);
  }
};

/**
 * Artifact-style push endpoint that can handle large structured content
 */
const handleArtifactPush = async (args, directory) => {
  const { file, artifactData, encoding = "utf8" } = args;

  if (!file || !artifactData) {
    throw new Error("File path and artifact data are required");
  }

  try {
    let content;

    // Handle different artifact data formats
    if (typeof artifactData === "string") {
      content = artifactData;
    } else if (artifactData.content) {
      content = artifactData.content;
    } else if (artifactData.data) {
      // Handle base64 encoded data
      if (artifactData.encoding === "base64") {
        content = Buffer.from(artifactData.data, "base64").toString("utf8");
      } else {
        content = artifactData.data;
      }
    } else {
      throw new Error("Invalid artifact data format");
    }

    const metadata = {
      sourceType: "artifact",
      encoding: encoding,
      force: artifactData.force || false,
      skipBackup: artifactData.skipBackup || false,
    };

    const { handleLargePushCommand } = await import("./commands/push.js");
    const success = await handleLargePushCommand(
      directory,
      file,
      content,
      metadata
    );

    if (success) {
      return {
        result: `Successfully pushed artifact content to ${file}`,
        success: true,
        file: file,
        size: Buffer.byteLength(content, "utf8"),
        sourceType: "artifact",
        timestamp: new Date().toISOString(),
      };
    } else {
      throw new Error(`Artifact push failed for ${file}`);
    }
  } catch (error) {
    throw new Error(`Artifact push failed: ${error.message}`);
  }
};

/**
 * Push validation endpoint to check if a push would succeed
 */
const handlePushValidation = async (args, directory) => {
  const { file, content, options = {} } = args;

  if (!file || content === undefined) {
    throw new Error("File path and content are required for validation");
  }

  try {
    const { validateContent, validateSyntax } = await import(
      "./commands/push.js"
    );
    const { checkWritePermission } = await import("./utils/security.js");

    // Check write permissions
    const isWritable = await checkWritePermission(directory);
    if (!isWritable) {
      return {
        valid: false,
        errors: ["No write permission in target directory"],
        warnings: [],
      };
    }

    // Validate content
    const contentValidation = validateContent(content, file);
    const syntaxValidation = await validateSyntax(content, file);

    const errors = [...contentValidation.warnings, ...syntaxValidation.errors];

    const warnings = [...syntaxValidation.warnings];

    return {
      valid: contentValidation.isValid && syntaxValidation.success,
      errors,
      warnings,
      size: contentValidation.size,
      sizeFormatted: contentValidation.sizeFormatted,
      lines: contentValidation.lines,
      canForce: !contentValidation.isValid && errors.length > 0,
    };
  } catch (error) {
    return {
      valid: false,
      errors: [`Validation failed: ${error.message}`],
      warnings: [],
    };
  }
};

/**
 * Enhanced tool definitions for push operations
 */
const enhancedPushToolDefinitions = [
  {
    name: "push",
    description:
      "Writes content to a specific file, creating a backup of the original first. Enhanced with large file support and validation.",
    input_schema: {
      type: "object",
      properties: {
        file: {
          type: "string",
          description: "The relative path of the file to write to.",
        },
        content: {
          type: "string",
          description: "The new content to write to the file.",
        },
        options: {
          type: "object",
          properties: {
            force: {
              type: "boolean",
              description: "Force push even if syntax validation fails.",
              default: false,
            },
            skipBackup: {
              type: "boolean",
              description: "Skip backup creation (not recommended).",
              default: false,
            },
            skipValidation: {
              type: "boolean",
              description: "Skip syntax validation (not recommended).",
              default: false,
            },
          },
        },
      },
      required: ["file", "content"],
      additionalProperties: false,
    },
  },
  {
    name: "push_chunked",
    description:
      "Push large files in chunks to avoid size limits. Use for files larger than 50MB.",
    input_schema: {
      type: "object",
      properties: {
        file: {
          type: "string",
          description: "The relative path of the file to write to.",
        },
        chunks: {
          type: "string",
          description: "The chunk content for this request.",
        },
        chunkIndex: {
          type: "integer",
          description: "Zero-based index of this chunk.",
        },
        totalChunks: {
          type: "integer",
          description: "Total number of chunks for this file.",
        },
        totalSize: {
          type: "integer",
          description: "Total expected size of the complete file in bytes.",
        },
        sessionId: {
          type: "string",
          description: "Unique session ID for this chunked upload.",
        },
      },
      required: [
        "file",
        "chunks",
        "chunkIndex",
        "totalChunks",
        "totalSize",
        "sessionId",
      ],
      additionalProperties: false,
    },
  },
  {
    name: "push_artifact",
    description:
      "Push content from artifact-like data structures. Optimized for large structured content.",
    input_schema: {
      type: "object",
      properties: {
        file: {
          type: "string",
          description: "The relative path of the file to write to.",
        },
        artifactData: {
          type: "object",
          description: "Artifact data containing content and metadata.",
          properties: {
            content: { type: "string" },
            data: { type: "string" },
            encoding: { type: "string", enum: ["utf8", "base64"] },
            force: { type: "boolean" },
            skipBackup: { type: "boolean" },
          },
        },
        encoding: {
          type: "string",
          description: "Content encoding.",
          default: "utf8",
        },
      },
      required: ["file", "artifactData"],
      additionalProperties: false,
    },
  },
  {
    name: "validate_push",
    description:
      "Validate whether a push operation would succeed without actually performing it.",
    input_schema: {
      type: "object",
      properties: {
        file: {
          type: "string",
          description: "The relative path of the file to validate.",
        },
        content: {
          type: "string",
          description: "The content to validate.",
        },
        options: {
          type: "object",
          properties: {
            checkSyntax: { type: "boolean", default: true },
            checkSize: { type: "boolean", default: true },
          },
        },
      },
      required: ["file", "content"],
      additionalProperties: false,
    },
  },
];

/**
 * Enhanced execute handler for push operations in Express server
 */
const enhancedPushExecuteHandler = async (tool_name, args, directory) => {
  switch (tool_name) {
    case "push":
      return await handleEnhancedPush(args, directory);

    case "push_chunked":
      return await handleChunkedPush(args, directory);

    case "push_artifact":
      return await handleArtifactPush(args, directory);

    case "validate_push":
      return await handlePushValidation(args, directory);

    default:
      throw new Error(`Unknown push tool: ${tool_name}`);
  }
};

// Export for testing and external use
export {
  ProlixExpressServer,
  toolDefinitions,
  setupEnhancedMiddleware,
  handleEnhancedPush,
  handleChunkedPush,
  handleArtifactPush,
  handlePushValidation,
  enhancedPushToolDefinitions,
  enhancedPushExecuteHandler,
};
