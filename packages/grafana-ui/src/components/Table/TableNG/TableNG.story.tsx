import { type Meta, type StoryFn } from '@storybook/react-webpack5';

import { FieldType, toDataFrame } from '@grafana/data';

import { useTheme2 } from '../../../themes/ThemeContext';
import { DashboardStoryCanvas } from '../../../utils/storybook/DashboardStoryCanvas';
import { prepDataForStorybook } from '../../../utils/storybook/data';

import { TableNG } from './TableNG';

const meta: Meta<typeof TableNG> = {
  title: 'Plugins/TableNG',
  component: TableNG,
  parameters: {
    controls: {
      exclude: ['onColumnResize', 'onSortByChange', 'onCellFilterAdded', 'ariaLabel', 'data', 'getActions'],
    },
  },
  args: {
    width: 700,
    height: 300,
    columnMinWidth: 130,
  },
};

const startTime = Date.UTC(2024, 5, 5, 10, 0, 0);

const frame = toDataFrame({
  fields: [
    { name: 'Time', type: FieldType.time, values: [0, 1, 2, 3, 4, 5].map((i) => startTime + i * 60_000) },
    { name: 'Service', type: FieldType.string, values: ['api', 'auth', 'billing', 'search', 'ingest', 'web'] },
    {
      name: 'Status',
      type: FieldType.string,
      values: ['Active', 'Active', 'Cancelled', 'Active', 'Cancelled', 'Active'],
    },
    { name: 'Latency', type: FieldType.number, values: [12.5, 48.25, 7, 103.75, 64, 21.5], config: { unit: 'ms' } },
  ],
});

export const Basic: StoryFn<typeof TableNG> = (args) => {
  const theme = useTheme2();
  const [data] = prepDataForStorybook([frame], theme);

  return (
    <DashboardStoryCanvas>
      <TableNG {...args} data={data} />
    </DashboardStoryCanvas>
  );
};

export default meta;
