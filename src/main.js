#!/usr/bin/env node

import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import path from "path";
import { handleTreeCommand } from "./commands/tree.js";
import { handleRecacheCommand } from "./commands/recache.js";
import { handlePullCommand } from "./commands/pull.js";
import { handlePushCommand } from "./commands/push.js";
// Import the enhanced reanalyze handler
import { handleReanalyzeCommand } from "./commands/reanalyze.js";
import { startServer } from "./server.js";
import { handleSearchCommand } from "./commands/search.js";
import { handleRevertCommand, handleVersionCleanupCommand } from "./commands/revert.js";
import {
  handleAddDependency,
  handleRemoveDependency,
} from "./commands/dependency.js";
import { handleEditCodeCommand } from "./commands/edit-code.js";

yargs(hideBin(process.argv))
  .option("dir", {
    alias: "d",
    type: "string",
    description: "The target directory for MCP operations",
    default: ".",
    coerce: (arg) => path.resolve(arg),
  })
  // Standard commands that haven't changed
  .command(
    "tree",
    "Displays the cached code structure",
    () => {},
    (argv) => {
      handleTreeCommand(argv.dir);
    }
  )
  .command(
    "recache",
    "Rebuilds the cache file while preserving existing analysis data",
    () => {},
    (argv) => {
      handleRecacheCommand(argv.dir);
    }
  )
  .command(
    "pull <files...>",
    "Reads and outputs the contents of one or more files",
    (yargs) => {
      yargs.positional("files", {
        describe: "A list of relative file paths to read",
        type: "string",
      });
    },
    (argv) => {
      handlePullCommand(argv.dir, argv.files);
    }
  )
  .command(
    "push <file> <content>",
    "Writes content to a file, creating a backup first",
    (yargs) => {
      yargs
        .positional("file", {
          describe: "The relative path of the file to write to",
          type: "string",
        })
        .positional("content", {
          describe: "The new content to write to the file",
          type: "string",
        });
    },
    (argv) => {
      handlePushCommand(argv.dir, argv.file, argv.content);
    }
  )
  // Enhanced reanalyze command with new options
  .command(
    "reanalyze [target]",
    "Analyzes files with an LLM and updates the cache",
    (yargs) => {
      yargs
        .positional("target", {
          describe:
            "The file or directory to analyze. Defaults to the root directory.",
          type: "string",
        })
        .option("batch", {
          alias: "b",
          type: "boolean",
          description:
            "Analyze all files in a single batch request (more efficient but higher token cost).",
          default: false,
        })
        .option("new-only", {
          alias: "n",
          type: "boolean", 
          description:
            "Only analyze files with placeholder content (newly cached files).",
          default: false,
        });
    },
    (argv) => {
      // Create options object for the enhanced reanalyze handler
      const options = {
        batch: argv.batch,
        newOnly: argv['new-only'] // Convert kebab-case to camelCase
      };
      
      handleReanalyzeCommand(argv.dir, argv.target, options);
    }
  )
  .command(
    "search <query>",
    "Searches for a string across all files in the project",
    (yargs) => {
      yargs.positional("query", {
        describe: "The string to search for",
        type: "string",
      });
    },
    (argv) => {
      handleSearchCommand(argv.dir, argv.query);
    }
  )
  // Enhanced revert command with version depth support
  .command(
    "revert <file> [depth]",
    "Restores a file from its versioned backups with depth support",
    (yargs) => {
      yargs
        .positional("file", {
          describe: "The relative path of the file to revert",
          type: "string"
        })
        .positional("depth", {
          describe: "Version depth (1=most recent, 2=second most recent, etc.) or 'list' to show versions",
          type: "string",
          default: "1"
        })
        .option("list", {
          alias: "l",
          type: "boolean",
          description: "List available versions for the file",
          default: false
        })
        .option("interactive", {
          alias: "i", 
          type: "boolean",
          description: "Prompt for confirmation before reverting",
          default: false
        })
        .option("force", {
          alias: "f",
          type: "boolean", 
          description: "Skip confirmation prompts",
          default: false
        })
        .option("migrate", {
          type: "boolean",
          description: "Migrate legacy .orig backups to version system",
          default: false
        })
        .option("skip-backup", {
          type: "boolean",
          description: "Skip creating backup of current file before revert",
          default: false
        })
        .option("author", {
          type: "string",
          description: "Author name for the revert operation",
        });
    },
    (argv) => {
      const options = {
        list: argv.list,
        interactive: argv.interactive,
        force: argv.force,
        migrate: argv.migrate,
        skipBackup: argv['skip-backup'],
        author: argv.author
      };
      
      handleRevertCommand(argv.dir, argv.file, argv.depth, options);
    }
  )
  // Version cleanup command
  .command(
    "cleanup-versions [file]",
    "Clean up old version backups to free space",
    (yargs) => {
      yargs
        .positional("file", {
          describe: "Specific file to clean (cleans all files if not specified)",
          type: "string"
        })
        .option("keep", {
          alias: "k",
          type: "number",
          description: "Number of versions to keep per file",
          default: 10
        })
        .option("older-than", {
          type: "number",
          description: "Remove versions older than N days"
        })
        .option("dry-run", {
          alias: "n",
          type: "boolean",
          description: "Show what would be deleted without actually deleting",
          default: false
        })
        .option("verbose", {
          alias: "v",
          type: "boolean",
          description: "Show detailed cleanup results",
          default: false
        });
    },
    (argv) => {
      const options = {
        keep: argv.keep,
        olderThan: argv['older-than'],
        dryRun: argv['dry-run'],
        verbose: argv.verbose
      };
      
      handleVersionCleanupCommand(argv.dir, argv.file, options);
    }
  )
  .command(
    "add-dependency <packageName>",
    "Adds an npm dependency to the project",
    (yargs) => {
      yargs
        .positional("packageName", { type: "string" })
        .option("dev", { type: "boolean", default: false });
    },
    (argv) => {
      handleAddDependency(argv.dir, argv.packageName, argv.dev);
    }
  )
  .command(
    "remove-dependency <packageName>",
    "Removes an npm dependency",
    (yargs) => yargs.positional("packageName", { type: "string" }),
    (argv) => {
      handleRemoveDependency(argv.dir, argv.packageName);
    }
  )
  // Enhanced edit-code command with better parameter handling
  .command(
    "edit-code <file> <action> <target> [newCode]",
    "Performs a surgical edit on a code file using ASTs with enhanced template literal support",
    (yargs) => {
      yargs
        .positional("file", { 
          type: "string",
          describe: "Relative path to the file to edit"
        })
        .positional("action", {
          choices: ["REPLACE", "INSERT_AFTER", "INSERT_BEFORE", "DELETE"],
          describe: "The edit operation to perform"
        })
        .positional("target", {
          type: "string",
          describe: "Code snippet to find (handles template literals safely)",
        })
        .positional("newCode", {
          type: "string",
          describe: "New code for insert/replace operations",
        })
        .option("language", {
          type: "string",
          describe: "Programming language override (auto-detected if not provided)",
          choices: ['js', 'javascript', 'ts', 'typescript', 'tsx', 'jsx', 'go', 'cpp', 'c', 'csharp', 'cs', 'lua', 'php', 'json', 'yaml', 'yml']
        })
        .option("sourceType", {
          type: "string",
          choices: ["module", "script"],
          default: "module",
          describe: "JavaScript source type for parser"
        });
    },
    (argv) => {
      handleEditCodeCommand(
        argv.dir,
        argv.file,
        argv.action,
        argv.target,
        argv.newCode,
        argv.language,
        argv.sourceType
      );
    }
  )
  .command(
    "start",
    "Starts the MCP HTTP server to listen for client requests",
    () => {},
    (argv) => {
      startServer(argv.dir);
    }
  )
  .demandCommand(1, "You need to specify a command.")
  .help()
  .alias("help", "h")
  .strict()
  .example('$0 reanalyze --batch', 'Analyze all files in a single API request')
  .example('$0 reanalyze --new-only', 'Only analyze files with placeholder content')  
  .example('$0 reanalyze src/ --batch --new-only', 'Batch analyze only new files in src directory')
  .example('$0 edit-code app.js REPLACE "const old = 42" "const updated = 100"', 'Replace code using AST matching')
  .example('$0 revert app.js', 'Revert to most recent version')
  .example('$0 revert app.js 3', 'Revert to 3rd most recent version')
  .example('$0 revert app.js list', 'Show version history')
  .example('$0 cleanup-versions --dry-run', 'Preview version cleanup')
  .epilogue('For more information, visit: https://github.com/your-repo/prolix-mcp')
  .argv;