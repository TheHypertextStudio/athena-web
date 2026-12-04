import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

interface ImplicitCreatedRoute {
  readonly file: string;
  readonly line: number;
  readonly postPath: string;
}

const ROUTES_DIRECTORY = resolve(import.meta.dirname, '../../src/routes');

function routeFiles(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return routeFiles(path);
    return entry.isFile() && extname(entry.name) === '.ts' ? [path] : [];
  });
}

function normalized(path: string): string {
  return path.replace(/:[^/]+/g, ':param').replace(/\/$/, '') || '/';
}

function literalRoutePath(node: ts.Node, method: 'get' | 'post'): string | null {
  for (let current = node.parent; !ts.isSourceFile(current); current = current.parent) {
    if (
      ts.isCallExpression(current) &&
      ts.isPropertyAccessExpression(current.expression) &&
      current.expression.name.text === method
    ) {
      const [path] = current.arguments;
      if (path && (ts.isStringLiteral(path) || ts.isNoSubstitutionTemplateLiteral(path))) {
        return path.text;
      }
    }
  }
  return null;
}

function routePaths(ast: ts.SourceFile, method: 'get' | 'post'): readonly string[] {
  const paths: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === method
    ) {
      const [path] = node.arguments;
      if (path && (ts.isStringLiteral(path) || ts.isNoSubstitutionTemplateLiteral(path))) {
        paths.push(path.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return paths;
}

/** Map each relatively imported name to the source file that declares it. */
function importedFiles(file: string, ast: ts.SourceFile): ReadonlyMap<string, string> {
  const files = new Map<string, string>();
  for (const statement of ast.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const specifier = statement.moduleSpecifier.text;
    const target = resolve(dirname(file), `${specifier}.ts`);
    const { importClause } = statement;
    if (!specifier.startsWith('.') || !importClause || !existsSync(target)) continue;
    if (importClause.name) files.set(importClause.name.text, target);
    if (importClause.namedBindings && ts.isNamedImports(importClause.namedBindings)) {
      for (const element of importClause.namedBindings.elements) {
        files.set(element.name.text, target);
      }
    }
  }
  return files;
}

/**
 * Find the files a router composes with `.route('/', child)`.
 *
 * Only a root mount counts: the children then share one URL space, so a GET in one sub-router
 * makes a member created by its sibling readable. A mount at any other path moves the URL.
 */
function rootMountedFiles(file: string, ast: ts.SourceFile): readonly string[] {
  const imports = importedFiles(file, ast);
  const mounted: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'route'
    ) {
      const [path, child] = node.arguments;
      if (
        path &&
        ts.isStringLiteral(path) &&
        path.text === '/' &&
        child &&
        ts.isIdentifier(child)
      ) {
        const target = imports.get(child.text);
        if (target) mounted.push(target);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return mounted;
}

function implicitCreatedRoutes(file: string, source: string): ImplicitCreatedRoute[] {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const routes: ImplicitCreatedRoute[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'created' &&
      node.arguments.length < 4
    ) {
      const postPath = literalRoutePath(node, 'post');
      if (postPath) {
        routes.push({
          file,
          line: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1,
          postPath,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return routes;
}

interface RouterSource {
  readonly file: string;
  readonly source: string;
  readonly getPaths: readonly string[];
  readonly mounted: readonly string[];
}

function readRouter(file: string): RouterSource {
  const source = readFileSync(file, 'utf8');
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  return {
    file,
    source,
    getPaths: routePaths(ast, 'get').map(normalized),
    mounted: rootMountedFiles(file, ast),
  };
}

/** Collect every GET path sharing a URL space with `router`: its own, its parent's, its siblings'. */
function readablePaths(router: RouterSource, routers: readonly RouterSource[]): Set<string> {
  const files = new Set([router.file]);
  for (const parent of routers.filter(({ mounted }) => mounted.includes(router.file))) {
    for (const file of [parent.file, ...parent.mounted]) files.add(file);
  }
  return new Set(routers.filter(({ file }) => files.has(file)).flatMap(({ getPaths }) => getPaths));
}

function memberPath(postPath: string): string {
  return normalized(postPath === '/' ? '/:id' : `${postPath.replace(/\/$/, '')}/:id`);
}

describe('created response route manifest', () => {
  it('auto-derives Location only when the same router exposes that member as a GET', () => {
    const routers = routeFiles(ROUTES_DIRECTORY).map(readRouter);
    const failures = routers.flatMap((router) => {
      const readable = readablePaths(router, routers);
      return implicitCreatedRoutes(router.file, router.source)
        .filter(({ postPath }) => !readable.has(memberPath(postPath)))
        .map(
          ({ file, line, postPath }) =>
            `${file}:${line} derives ${memberPath(postPath)} without a matching GET`,
        );
    });
    expect(failures).toEqual([]);
  });
});
