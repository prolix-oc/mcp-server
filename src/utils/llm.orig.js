import OpenAI from 'openai';
import { getConfig } from './config.js';
import chalk from 'chalk';

let openai;
let llmConfig;

async function getOpenAIClient() {
  if (openai) {
    return openai;
  }

  llmConfig = await getConfig();
  const { apiKey, endpoint } = llmConfig.llm;

  if (!apiKey || apiKey.includes('YOUR_API_KEY')) {
    console.error(chalk.red.bold('API key is missing!'));
    console.log(chalk.cyan(`Please add your key to ${path.join(os.homedir(), '.prolix-mcp', 'config.json')}`));
    throw new Error('API key not configured.');
  }

  openai = new OpenAI({
    apiKey,
    baseURL: endpoint,
  });

  return openai;
}

/**
 * Validates and cleans JSON response from LLM
 * @param {string} content - Raw response content from LLM
 * @returns {object|null} Parsed JSON object or null if invalid
 */
function validateAndParseResponse(content) {
  if (!content) return null;
  
  try {
    // Remove any markdown code blocks if present
    let cleanContent = content.trim();
    if (cleanContent.startsWith('```json')) {
      cleanContent = cleanContent.replace(/^```json\s*/, '').replace(/\s*```$/, '');
    } else if (cleanContent.startsWith('```')) {
      cleanContent = cleanContent.replace(/^```\s*/, '').replace(/\s*```$/, '');
    }
    
    // Remove any leading/trailing text that isn't JSON
    const jsonMatch = cleanContent.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      cleanContent = jsonMatch[0];
    }
    
    const parsed = JSON.parse(cleanContent);
    
    // Validate required fields
    if (!parsed.summary || !parsed.responsibilities) {
      console.warn(chalk.yellow('Response missing required fields'));
      return null;
    }
    
    // Ensure strings are not empty or just whitespace
    if (typeof parsed.summary !== 'string' || parsed.summary.trim().length === 0) {
      console.warn(chalk.yellow('Summary is empty or invalid'));
      return null;
    }
    
    if (typeof parsed.responsibilities !== 'string' || parsed.responsibilities.trim().length === 0) {
      console.warn(chalk.yellow('Responsibilities is empty or invalid'));
      return null;
    }
    
    return {
      summary: parsed.summary.trim(),
      responsibilities: parsed.responsibilities.trim()
    };
  } catch (error) {
    console.warn(chalk.yellow(`JSON parsing failed: ${error.message}`));
    return null;
  }
}

/**
 * Analyzes a code snippet using the configured LLM with robust error handling.
 * @param {string} codeContent - The raw code of the file to analyze.
 * @param {number} retries - Number of retry attempts remaining
 * @returns {Promise<{summary: string, responsibilities: string}|null>} - The parsed analysis.
 */
export async function analyzeCode(codeContent, retries = 2) {
  const client = await getOpenAIClient();

  // Enhanced system prompt with better formatting instructions
  const systemPrompt = `You are a code analysis expert. Analyze the provided code and respond with a JSON object containing exactly two fields:

CRITICAL FORMATTING REQUIREMENTS:
1. Your response must be ONLY a valid JSON object
2. No markdown, no code blocks, no explanations, no additional text
3. The JSON must have exactly these two string fields: "summary" and "responsibilities"
4. Each field must be exactly one sentence ending with a period
5. Summary should describe what the code does
6. Responsibilities should describe what the code is responsible for

REQUIRED FORMAT:
{"summary": "A single sentence describing what this code module does.", "responsibilities": "A single sentence describing what this module is responsible for."}

Your response must start with { and end with }. Nothing else.`;

  const userPrompt = `Analyze this code and provide the JSON response:

${codeContent}`;

  try {
    const response = await client.chat.completions.create({
      model: llmConfig.llm.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.3, // Lower temperature for more consistent formatting
      max_tokens: llmConfig.llm.maxTokens || 200,
      response_format: { type: 'json_object' }, // Force JSON mode if available
    });

    const content = response.choices[0].message.content;
    const result = validateAndParseResponse(content);
    
    if (result) {
      return result;
    } else if (retries > 0) {
      console.warn(chalk.yellow(`Retrying analysis due to invalid response... (${retries} retries left)`));
      return await analyzeCode(codeContent, retries - 1);
    } else {
      console.error(chalk.red('Failed to get valid response after all retries'));
      return null;
    }
  } catch (error) {
    if (retries > 0) {
      console.warn(chalk.yellow(`API error, retrying... (${retries} retries left): ${error.message}`));
      // Wait a bit before retrying
      await new Promise(resolve => setTimeout(resolve, 1000));
      return await analyzeCode(codeContent, retries - 1);
    } else {
      console.error(chalk.red('Error during LLM API call:'), error);
      return null;
    }
  }
}

/**
 * Validates batch analysis response
 * @param {string} content - Raw response content from LLM
 * @param {string[]} expectedPaths - Expected file paths
 * @returns {object|null} Validated batch analysis or null if invalid
 */
function validateBatchResponse(content, expectedPaths) {
  const result = validateAndParseResponse(content);
  if (!result) return null;
  
  // For batch responses, result should be an object with file paths as keys
  if (typeof result !== 'object' || Array.isArray(result)) {
    console.warn(chalk.yellow('Batch response is not an object'));
    return null;
  }
  
  // Validate each file entry
  const validatedResult = {};
  for (const [filePath, analysis] of Object.entries(result)) {
    if (analysis && 
        typeof analysis.summary === 'string' && 
        typeof analysis.responsibilities === 'string' &&
        analysis.summary.trim().length > 0 &&
        analysis.responsibilities.trim().length > 0) {
      validatedResult[filePath] = {
        summary: analysis.summary.trim(),
        responsibilities: analysis.responsibilities.trim()
      };
    } else {
      console.warn(chalk.yellow(`Invalid analysis for file: ${filePath}`));
    }
  }
  
  return Object.keys(validatedResult).length > 0 ? validatedResult : null;
}

/**
 * Analyzes an entire project in a single batch request with improved error handling.
 * @param {Array<{path: string, content: string}>} files - Array of file objects.
 * @param {number} retries - Number of retry attempts remaining
 * @returns {Promise<object|null>} A dictionary mapping file paths to their analysis.
 */
export async function analyzeProjectBatch(files, retries = 2) {
  const client = await getOpenAIClient();
  llmConfig = llmConfig || await getConfig();

  const expectedPaths = files.map(f => f.path);

  const systemPrompt = `You are a code analysis expert. You will receive multiple code files to analyze.

CRITICAL FORMATTING REQUIREMENTS:
1. Your response must be ONLY a valid JSON object
2. No markdown, no code blocks, no explanations, no additional text
3. The JSON keys must be the exact file paths provided
4. Each value must be an object with "summary" and "responsibilities" fields
5. Each field must be exactly one sentence ending with a period
6. Summary should describe what the code does
7. Responsibilities should describe what the code is responsible for

REQUIRED FORMAT:
{
  "file/path/one.js": {"summary": "A single sentence.", "responsibilities": "A single sentence."},
  "file/path/two.js": {"summary": "A single sentence.", "responsibilities": "A single sentence."}
}

Your response must start with { and end with }. Nothing else.`;

  const combinedContent = files
    .map(file => `## FILE: ${file.path}\n\n${file.content}`)
    .join('\n\n---\n\n');

  const userPrompt = `Analyze these code files and provide the JSON response:

${combinedContent}`;

  try {
    const response = await client.chat.completions.create({
      model: llmConfig.llm.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.3,
      max_tokens: Math.max(8192, files.length * 100), // Scale tokens with number of files
      response_format: { type: 'json_object' },
    });

    const content = response.choices[0].message.content;
    const result = validateBatchResponse(content, expectedPaths);
    
    if (result) {
      return result;
    } else if (retries > 0) {
      console.warn(chalk.yellow(`Retrying batch analysis due to invalid response... (${retries} retries left)`));
      return await analyzeProjectBatch(files, retries - 1);
    } else {
      console.error(chalk.red('Failed to get valid batch response after all retries'));
      return null;
    }
  } catch (error) {
    if (retries > 0) {
      console.warn(chalk.yellow(`Batch API error, retrying... (${retries} retries left): ${error.message}`));
      await new Promise(resolve => setTimeout(resolve, 2000));
      return await analyzeProjectBatch(files, retries - 1);
    } else {
      console.error(chalk.red('Error during batch LLM API call:'), error);
      return null;
    }
  }
}