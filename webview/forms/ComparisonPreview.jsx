import { comparisonController } from './comparison-controller.mjs';
import { For, createSignal } from 'solid-js';
import { Preview } from './Preview.jsx';

export const comparisonStrings = locale => locale.startsWith('ru') ? {
  compare: 'Сравнить интерфейсы', back: 'Вернуться к форме', width: 'Ширина каждой формы',
  hint: 'Общий выбор и ширина. Перетаскивание и изменение структуры доступны после возврата к форме.',
  taxi: 'Такси · 8.3.27', modern: '1С · 8.5', theme: 'Тема 1С', light: 'Светлая', dark: 'Тёмная',
} : { compare: 'Compare interfaces', back: 'Return to form', width: 'Width of each form',
  hint: 'Shared selection and width. Return to the form to drag or edit its structure.', taxi: 'Taxi · 8.3.27', modern: '1C · 8.5', theme: '1C theme', light: 'Light', dark: 'Dark' };

export function ComparisonPreview(props) {
  const s = comparisonStrings(props.controller.state.locale);
  const [theme, setTheme] = createSignal('light');
  const [width, setWidth] = createSignal(760);
  const controllers = ['taxi-8.3.27', 'version-8.5'].map(profile => comparisonController(props.controller, profile, profile === 'version-8.5' ? theme : () => 'light'));
  return <section class="form-comparison" aria-label={s.compare} onDragStart={event => {event.preventDefault();event.stopPropagation();}}
    onContextMenu={event => {event.preventDefault();event.stopPropagation();}}>
    <header><button type="button" onClick={props.close}>{s.back}</button>
      <label>{s.width}<input type="number" min="320" max="2400" step="20" value={width()}
        onChange={event => setWidth(Math.min(2400, Math.max(320, Number(event.currentTarget.value) || 760)))}/></label>
      <label>{s.theme}<select data-comparison-theme value={theme()} onChange={event => setTheme(event.currentTarget.value)}>
        <option value="light">{s.light}</option><option value="dark">{s.dark}</option>
      </select></label><span>{s.hint}</span>
    </header>
    <div class="form-comparison-columns"><For each={controllers}>{(controller, index) => <section>
      <h3>{index() ? s.modern : s.taxi}</h3><div class="form-comparison-scroll"><div class="form-comparison-frame" style={{width:width()+'px'}}>
        <Preview controller={controller}/>
      </div></div>
    </section>}</For></div>
  </section>;
}
