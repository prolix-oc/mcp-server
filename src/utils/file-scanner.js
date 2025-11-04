import fs from 'fs/promises';
import path from 'path';
import ignore from 'ignore';

/**
 * File extensions that should be included in the cache.
 * These are primarily text-based files that are relevant for code analysis.
 */
const ALLOWED_EXTENSIONS = new Set([
  // JavaScript/TypeScript
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.mjs',
  '.cjs',
  // Web technologies
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.sass',
  '.less',
  '.vue',
  '.svelte',
  // Configuration files
  '.json',
  '.jsonc',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.conf',
  '.config',
  // Documentation
  '.md',
  '.mdx',
  '.txt',
  '.rst',
  '.adoc',
  // Programming languages
  '.py',
  '.java',
  '.c',
  '.cpp',
  '.cc',
  '.cxx',
  '.h',
  '.hpp',
  '.cs',
  '.php',
  '.rb',
  '.go',
  '.rs',
  '.swift',
  '.kt',
  '.scala',
  '.sh',
  '.bash',
  '.zsh',
  '.fish',
  '.ps1',
  '.bat',
  '.cmd',
  // Data formats
  '.xml',
  '.csv',
  '.tsv',
  '.sql',
  // Build and package files
  '.dockerfile',
  '.dockerignore',
  '.gitignore',
  '.gitattributes',
  '.editorconfig',
  '.prettierrc',
  '.eslintrc',
  '.babelrc',
  // Environment and config
  '.env',
  '.env.local',
  '.env.development',
  '.env.production',
  // Other common text files
  '.log',
  '.prisma',
  '.graphql',
  '.gql',
  '.proto',
]);

/**
 * Binary file extensions that should never be cached.
 * These files are not useful for code analysis and take up unnecessary space.
 */
const BINARY_EXTENSIONS = new Set([
  // Images
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.bmp',
  '.ico',
  '.svg',
  '.webp',
  '.tiff',
  '.tif',
  // Audio/Video
  '.mp3',
  '.mp4',
  '.avi',
  '.mov',
  '.wmv',
  '.flv',
  '.webm',
  '.mkv',
  '.wav',
  '.flac',
  '.aac',
  // Archives
  '.zip',
  '.rar',
  '.7z',
  '.tar',
  '.gz',
  '.bz2',
  '.xz',
  // Documents
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  // Executables and libraries
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.a',
  '.lib',
  '.bin',
  // Fonts
  '.ttf',
  '.otf',
  '.woff',
  '.woff2',
  '.eot',
  // Other binary formats
  '.db',
  '.sqlite',
  '.sqlite3',
  '.cache',
  '.tmp',
  '.temp',
]);

/**
 * Files and directories that should always be ignored regardless of .gitignore.
 */
const ALWAYS_IGNORE = new Set([
  'node_modules',
  '.git',
  '.github',
  '.cached_structure.json',
  '.DS_Store',
  'Thumbs.db',
  '.nyc_output',
  'coverage',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.output',
  '.vercel',
  '.netlify',
]);

/**
 * Determines if a file should be included in the cache based on its extension.
 * @param {string} filePath - The file path to check.
 * @returns {boolean} True if the file should be cached, false otherwise.
 */
function shouldCacheFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();

  // If it's a known binary extension, exclude it
  if (BINARY_EXTENSIONS.has(ext)) {
    return false;
  }

  // If it's in our allowed extensions, include it
  if (ALLOWED_EXTENSIONS.has(ext)) {
    return true;
  }

  // For files without extensions, check if they might be scripts or config files
  if (!ext) {
    const fileName = path.basename(filePath).toLowerCase();
    const commonConfigFiles = [
      'dockerfile',
      'makefile',
      'rakefile',
      'gemfile',
      'podfile',
      'license',
      'readme',
      'changelog',
      'authors',
      'contributors',
    ];

    // Include common config files and license/readme files
    if (commonConfigFiles.some((config) => fileName.includes(config))) {
      return true;
    }

    // Exclude other extensionless files as they're likely binary
    return false;
  }

  // For unknown extensions, err on the side of caution and exclude
  // This prevents caching potentially large binary files
  return false;
}

/**
 * Recursively finds all files in a directory, respecting .gitignore rules and filtering by file type.
 * @param {string} dirPath - The directory to start scanning from.
 * @param {string} rootDir - The absolute root of the project for correct relative paths.
 * @param {import('ignore').Ignore} gitignore - An initialized 'ignore' instance.
 * @returns {Promise<string[]>} A list of relative file paths for cacheable files.
 */
async function findFiles(dirPath, rootDir, gitignore) {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  let files = [];

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    const relativePath = path.relative(rootDir, fullPath);

    // Always ignore certain directories and files
    if (ALWAYS_IGNORE.has(entry.name)) {
      continue;
    }

    // Respect .gitignore rules
    if (gitignore.ignores(relativePath)) {
      continue;
    }

    if (entry.isDirectory()) {
      files = files.concat(await findFiles(fullPath, rootDir, gitignore));
    } else {
      // Only cache files that pass our filtering criteria
      if (shouldCacheFile(relativePath)) {
        files.push(relativePath);
      }
    }
  }

  return files;
}

/**
 * Gets all relevant code files from a directory.
 * Only includes text-based files that are useful for code analysis.
 * @param {string} directory - The root directory of the codebase.
 * @returns {Promise<string[]>} A list of relative file paths for cacheable files.
 */
export async function getAllCodeFiles(directory) {
  const gitignore = ignore();

  try {
    const gitignoreContent = await fs.readFile(
      path.join(directory, '.gitignore'),
      'utf8'
    );
    gitignore.add(gitignoreContent);
  } catch (error) {
    // It's fine if no .gitignore exists.
  }

  return findFiles(directory, directory, gitignore);
}
