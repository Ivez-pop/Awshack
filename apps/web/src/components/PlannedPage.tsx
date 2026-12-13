import type { ReactNode } from 'react';
import { Card, PlannedBanner } from '@cep/ui';

/** Standard body for pages whose backend/feature is specified but not built. Lists the API it will use. */
export function PlannedPage({ title, module, endpoints, children }: { title: string; module: string; endpoints?: string[]; children?: ReactNode }) {
  return (
    <div>
      <h1>{title}</h1>
      <PlannedBanner>This screen is a skeleton for module “{module}”. No data is shown and no action is performed.</PlannedBanner>
      {endpoints && endpoints.length > 0 && (
        <Card title="Planned API usage">
          <ul>{endpoints.map((e) => <li key={e}><code>{e}</code></li>)}</ul>
        </Card>
      )}
      {children}
    </div>
  );
}
