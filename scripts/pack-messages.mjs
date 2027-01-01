import { parseSync } from "@babel/core";

/** Keep authored translations type-checked. At build time store keys only once
 * and use dense string columns rather than allocating a second key dictionary. */
export function packMessages(source) {
  const file = parseSync(source,{filename:"messages.ts",babelrc:false,configFile:false,sourceType:"module",parserOpts:{plugins:["typescript"]}}).program;
  const locales = new Map();
  for (const statement of file.body) {
    if (statement.type !== "VariableDeclaration") continue;
    for (const declaration of statement.declarations) {
      if (declaration.id.type!=="Identifier" || !["en", "ru"].includes(declaration.id.name)) continue;
      const expression = declaration.init;
      const object = expression?.type==="TSAsExpression" ? expression.expression : expression;
      if (!object || object.type!=="ObjectExpression") throw new Error("Expected literal messages");
      const table = new Map();
      for (const property of object.properties) {
        const key=property.key?.type==="Identifier"?property.key.name:property.key?.type==="StringLiteral"?property.key.value:undefined;
        if (property.type!=="ObjectProperty" || property.computed || key===undefined
          || property.value.type!=="StringLiteral" || table.has(key)) throw new Error("Invalid message entry");
        table.set(key,property.value.value);
      }
      locales.set(declaration.id.name, table);
    }
  }
  const en = locales.get("en"), ru = locales.get("ru");
  if (!en || !ru || en.size !== ru.size || [...en.keys()].some(key => !ru.has(key))) throw new Error("Message locales differ");
  const keys = [...en.keys()];
  const index = Object.fromEntries(keys.map((key,i) => [key,i]));
  const columns = [keys.map(key=>en.get(key)),keys.map(key=>ru.get(key))];
  // Retain the original message function body; only replace its dictionary lookup.
  const raw = file.body.find(statement => statement.type==="ExportNamedDeclaration" && statement.declaration?.type==="FunctionDeclaration" && statement.declaration.id?.name==="message");
  const lookup = '(language.toLowerCase().startsWith("ru") ? ru : en)[key]';
  if (!raw || !source.slice(raw.start,raw.end).includes(lookup)) throw new Error("Unexpected message lookup");
  const method = source.slice(raw.start,raw.end).replace(lookup,'columns[language.toLowerCase().startsWith("ru")?1:0][index[key]]');
  return { code: `const index=${JSON.stringify(index)};const columns=${JSON.stringify(columns)};\n${method}`, keys, columns };
}
