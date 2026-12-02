const FUNCTION_NODES = 'FunctionDeclaration, FunctionExpression, ArrowFunctionExpression';

/** Unwrap a defaulted parameter (`param = defaultValue`) to inspect its typed binding. */
function bindingForParam(param) {
  return param.type === 'AssignmentPattern' ? param.left : param;
}

/** Return the first inline `TSTypeLiteral` nested in a parameter's type annotation, or null. */
function findInlineTypeLiteral(typeNode) {
  if (!typeNode || typeof typeNode !== 'object') return null;
  switch (typeNode.type) {
    case 'TSTypeLiteral':
      return typeNode;
    case 'TSUnionType':
    case 'TSIntersectionType':
      for (const child of typeNode.types) {
        const match = findInlineTypeLiteral(child);
        if (match) return match;
      }
      return null;
    case 'TSParenthesizedType':
    case 'TSArrayType':
      return findInlineTypeLiteral(typeNode.typeAnnotation ?? typeNode.elementType);
    case 'TSTypeAnnotation':
      return findInlineTypeLiteral(typeNode.typeAnnotation);
    default:
      return null;
  }
}

/** Reject inline `{ ... }` object typedefs in function and component parameter lists. */
export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Require named interface or type aliases for function parameter objects.',
    },
    schema: [],
    messages: {
      noInlineParamType:
        'Extract inline object parameter typedef into a named interface or type declaration.',
    },
  },
  create(context) {
    return {
      [FUNCTION_NODES](node) {
        for (const param of node.params) {
          const binding = bindingForParam(param);
          const literal = findInlineTypeLiteral(binding.typeAnnotation);
          if (literal) {
            context.report({ node: literal, messageId: 'noInlineParamType' });
          }
        }
      },
    };
  },
};
