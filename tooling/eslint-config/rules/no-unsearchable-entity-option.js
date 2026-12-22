/** Return the property name when an expression reads `something.id` or `something.projectId`. */
function idProperty(expression) {
  if (expression?.type !== 'MemberExpression' || expression.computed) return null;
  const { name } = expression.property;
  return name === 'id' || name?.endsWith('Id') ? name : null;
}

/** Reject native options that stand for records people create, because a native list has no search. */
export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Require a searchable picker wherever a person chooses an entity.',
    },
    schema: [],
    messages: {
      useEntitySelect:
        'People must be able to search for an entity. Use EntitySelect from @docket/ui/components instead of a native option per record.',
    },
  },
  create(context) {
    return {
      'JSXOpeningElement[name.name="option"] > JSXAttribute[name.name="value"]'(node) {
        if (idProperty(node.value?.expression)) {
          context.report({ node, messageId: 'useEntitySelect' });
        }
      },
    };
  },
};
