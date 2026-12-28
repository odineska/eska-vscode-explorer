import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import assert from 'node:assert/strict';

// Native control case IDs at lengths 0, 1 and 1024. One owner per profile per window.
const profiles = [
  ['Independent', 'Day', false, [1, 2, 5]],
  ['Independent', 'Day', true, [6, 7, 13]],
  ['Independent', 'Month', true, [14, 15, 19]],
  ['Independent', 'Second', false, [20, 21, 26]],
  ['Independent', 'Second', true, [27, 28, 31]],
  ['RecorderSubordinate', 'Day', false, [32, 33, 35]],
  ['RecorderSubordinate', 'Month', false, [36, 37, 38]],
  ['RecorderSubordinate', 'RecorderPosition', false, [39, 40, 44]],
];

/** Standalone metadata-only XML 2.20. Keep a sibling of each kind and non-ASCII bytes. */
export async function createFixture(root) {
  const length = Number(process.env.ESKA_STRING_LENGTH ?? 0);
  const column = [0, 1, 1024].indexOf(length);
  assert.notEqual(column, -1, 'expected a boundary length');
  const owners = profiles.map(([writeMode, period, main, numbers]) => ({
    ownerName: 'F_Probe' + String(numbers[column]).padStart(2, '0'), writeMode, period, main,
  }));
  return { ...await createPeriodicProject(root, owners), length };
}

export async function createPeriodicProject(root, owners, controls = []) {
  const source = join(root, 'src');
  await mkdir(source, { recursive: true });
  await writeFile(join(root, 'eska.toml'), "[project]\nname='periodic-attributes'\ntype='configuration'\nsource='src'\n");
  let serial = 0;
  const uuid = () => '6d384915-540b-4696-8853-' + String(++serial).padStart(12, '0');
  const header = '\uFEFF<?xml version="1.0" encoding="UTF-8"?>\r\n'
    + '<MetaDataObject xmlns="http://v8.1c.ru/8.3/MDClasses" xmlns:v8="http://v8.1c.ru/8.1/data/core" '
    + 'xmlns:cfg="http://v8.1c.ru/8.1/data/enterprise/current-config" xmlns:xr="http://v8.1c.ru/8.3/xcf/readable" '
    + 'xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" version="2.20">';
  const registrations = [];
  async function write(kind, name, properties, children = []) {
    const configuration = kind === 'Configuration';
    const dir = configuration ? source : join(source, kind === 'ChartOfCharacteristicTypes' ? 'ChartsOfCharacteristicTypes' : kind + 's');
    await mkdir(dir, { recursive: true });
    if (!configuration) registrations.push(`<${kind}>${name}</${kind}>`);
    const lines = [header, `\t<${kind} uuid="${uuid()}">`, '\t\t<Properties>',
      `\t\t\t<Name>${name}</Name><Synonym/><Comment>Сохранить 😀 &amp; CRLF</Comment>`,
      ...properties.map(value => '\t\t\t' + value), '\t\t</Properties>',
      '\t\t<ChildObjects>', ...children.map(value => '\t\t\t' + value), '\t\t</ChildObjects>',
      `\t</${kind}>`, '</MetaDataObject>'];
    await writeFile(join(dir, (configuration ? kind : name) + '.xml'), lines.join('\r\n'));
  }
  await write('Language', 'Русский', ['<LanguageCode>ru</LanguageCode>']);
  await write('Catalog', 'Клиенты', []);
  await write('Catalog', 'Товары', []);
  await write('DefinedType', 'ПроверочныйТип', [
    '<Type><v8:Type>cfg:CatalogRef.Клиенты</v8:Type><v8:Type>cfg:CatalogRef.Товары</v8:Type></Type>',
  ]);
  const field = (kind, name, size) => `<${kind} uuid="${uuid()}"><Properties><Name>${name}</Name>`
    + '<Synonym/><Comment>Исходное значение</Comment><Type><v8:Type>xs:string</v8:Type>'
    + `<v8:StringQualifiers><v8:Length>${size}</v8:Length><v8:AllowedLength>Variable</v8:AllowedLength>`
    + `</v8:StringQualifiers></Type><Indexing>DontIndex</Indexing></Properties></${kind}>`;
  const records = [];
  for (const { ownerName, writeMode, period, main, first = false, last = false } of [...owners, ...controls]) {
    if (writeMode === 'RecorderSubordinate')
      records.push(`<xr:Item xsi:type="xr:MDObjectRef">InformationRegister.${ownerName}</xr:Item>`);
    await write('InformationRegister', ownerName, [
      `<InformationRegisterPeriodicity>${period}</InformationRegisterPeriodicity>`,
      `<WriteMode>${writeMode}</WriteMode>`, `<MainFilterOnPeriod>${main}</MainFilterOnPeriod>`,
      `<EnableTotalsSliceFirst>${first}</EnableTotalsSliceFirst>`, `<EnableTotalsSliceLast>${last}</EnableTotalsSliceLast>`,
    ], [field('Resource', 'ProbeValue', 0), field('Attribute', 'Контроль', 23), field('Dimension', 'ProbeKey', 10)]);
  }
  await write('Document', 'Заявка', ['<RegisterRecords>', ...records, '</RegisterRecords>']);
  if (controls.length) {
    await write('Enum', 'Состояние', []);
    await write('ChartOfCharacteristicTypes', 'Свойства', []);
  }
  await write('Configuration', 'Контроль', ['<DefaultLanguage>Language.Русский</DefaultLanguage>', '<CompatibilityMode>Version8_3_27</CompatibilityMode>'], registrations);
  // A real descriptor intentionally absent from Configuration.ChildObjects.
  if (controls.length) await write('Catalog', 'ВнеКорня', []);
  return { root, source, owners, controls };
}

// Matrix fixtures contain only the exported project, never the native data directory.
export async function copyPeriodicMatrix(root, variable, prefix, size) {
  const fixture = process.env[variable];
  assert.ok(fixture && isAbsolute(fixture), `Set ${variable} to the small ${prefix} project`);
  const source = join(root, 'src');
  await mkdir(root, { recursive: true });
  await cp(join(fixture, 'eska.toml'), join(root, 'eska.toml'));
  await cp(join(fixture, 'src'), source, { recursive: true });
  const matrix = JSON.parse(await readFile(join(fixture, '..', 'matrix.json'), 'utf8'));
  const names = size === undefined ? [prefix] : Array.from({ length: size }, (_, i) => prefix + '0' + (i + 1));
  assert.deepEqual(matrix.map(row => row.name), names);
  const owners = matrix.map(({ name: ownerName, ...profile }) => ({ ownerName, ...profile }));
  return { root, source, owners: process.env.ESKA_CREATE_MODE === 'guard' ? owners.slice(0, 2) : owners };
}
