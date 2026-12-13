import { CloudWatchClient, GetMetricDataCommand } from '@aws-sdk/client-cloudwatch';

/** Platform signals AWS already records: Cognito sign-ins and API function crashes. Nothing is counted per request by the app. */
export class CloudWatchActivity {
  constructor(private readonly cw: CloudWatchClient, private readonly o: { userPoolId: string; clientId: string; functionName?: string }) {}
  async read(from: Date, to: Date): Promise<{ signIns: number; errorRate: number }> {
    const sum = (id: string, ns: string, name: string, dims: Record<string, string>) => ({
      Id: id, MetricStat: { Metric: { Namespace: ns, MetricName: name, Dimensions: Object.entries(dims).map(([Name, Value]) => ({ Name, Value })) }, Period: 3600, Stat: 'Sum' },
    });
    const fn = this.o.functionName;
    const r = await this.cw.send(new GetMetricDataCommand({
      StartTime: from, EndTime: to,
      MetricDataQueries: [
        sum('signins', 'AWS/Cognito', 'SignInSuccesses', { UserPool: this.o.userPoolId, UserPoolClient: this.o.clientId }),
        ...(fn ? [sum('errors', 'AWS/Lambda', 'Errors', { FunctionName: fn }), sum('calls', 'AWS/Lambda', 'Invocations', { FunctionName: fn })] : []),
      ],
    }));
    const total = (id: string) => (r.MetricDataResults ?? []).find((m) => m.Id === id)?.Values?.reduce((a, b) => a + b, 0) ?? 0;
    const calls = total('calls');
    return { signIns: total('signins'), errorRate: calls ? total('errors') / calls : 0 };
  }
}
