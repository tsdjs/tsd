import path from 'path';
import readPkgUp from 'read-pkg-up';
import pathExists from 'path-exists';
import globby from 'globby';
import {getDiagnostics as getTSDiagnostics} from './compiler';
import loadConfig from './config';
import getCustomDiagnostics from './rules';
import {Context, Config, Diagnostic, PackageJsonWithTsdConfig, TsdError} from './interfaces';

export interface Options {
	cwd: string;
	typingsFile?: string;
	testFiles?: readonly string[];
}

const findTypingsFile = async (pkg: PackageJsonWithTsdConfig, options: Options): Promise<string> => {
	const typings =
		options.typingsFile ||
		pkg.types ||
		pkg.typings ||
		(pkg.main && path.parse(pkg.main).name + '.d.ts') ||
		'index.d.ts';

	const typingsPath = path.join(options.cwd, typings);
	const typingsExist = await pathExists(typingsPath);

	if (!typingsExist) {
		throw new TsdError(`The type definition \`${typings}\` does not exist at \`${typingsPath}\`. Is the path correct? Create one and try again.`);
	}

	return typings;
};

const normalizeTypingsFilePath = (typingsFilePath: string, options: Options) => {
	if (options.typingsFile) {
		return path.basename(typingsFilePath);
	}

	return typingsFilePath;
};

const findCustomTestFiles = async (testFilesPattern: readonly string[], cwd: string) => {
	const testFiles = await globby(testFilesPattern, {cwd});

	if (testFiles.length === 0) {
		throw new TsdError('Could not find any test files with the given pattern(s). Create one and try again.');
	}

	return testFiles.map(file => path.join(cwd, file));
};

const findTestFiles = async (typingsFilePath: string, options: Options & {config: Config}) => {
	if (options.testFiles?.length) {
		return findCustomTestFiles(options.testFiles, options.cwd);
	}

	// Return only the filename if the `typingsFile` option is used.
	const typingsFile = normalizeTypingsFilePath(typingsFilePath, options);

	const testDir = options.config.directory;
	const extensions = ['ts', 'tsx', 'mts', 'cts'];
	const candidates = extensions.map(extension => typingsFile.replace(/\.d\.[cm]?ts$/, `.test-d.${extension}`));

	let testFiles = await globby(candidates, {cwd: options.cwd});

	if (testFiles.length === 0) {
		testFiles = await globby(extensions.map(extension => `${testDir}/**/*.${extension}`), {
			cwd: options.cwd,
			ignore: ['**/*.d.mts', '**/*.d.cts'],
		});
	}

	if (testFiles.length === 0 && (/\.d\.[cm]ts$/.test(typingsFile) || !(await pathExists(path.join(options.cwd, testDir))))) {
		throw new TsdError(`Could not find any of the test files ${candidates.join(', ')} in \`${options.cwd}\`. Create one and try again.`);
	}

	return testFiles.map(fileName => path.join(options.cwd, fileName));
};

/**
 * Type check the type definition of the project.
 *
 * @returns A promise which resolves the diagnostics of the type definition.
 */
export default async (options: Options = {cwd: process.cwd()}): Promise<Diagnostic[]> => {
	const pkgResult = await readPkgUp({cwd: options.cwd});

	if (!pkgResult) {
		throw new TsdError(`No \`package.json\` file found in \`${options.cwd}\`. Make sure you are running the command in a Node.js project.`);
	}

	const pkg = pkgResult.packageJson as PackageJsonWithTsdConfig;
	const config = loadConfig(pkg, options.cwd);

	// Look for a typings file, otherwise use `index.d.ts` in the root directory. If the file is not found, throw an error.
	const typingsFile = await findTypingsFile(pkg, options);

	const testFiles = await findTestFiles(typingsFile, {
		...options,
		config
	});

	const context: Context = {
		cwd: options.cwd,
		pkg,
		typingsFile,
		testFiles,
		config
	};

	return [
		...getCustomDiagnostics(context),
		...getTSDiagnostics(context)
	];
};
