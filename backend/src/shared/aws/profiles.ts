import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

/** Campus details used for eligibility (USER#<sub> PROFILE in the gate flow table). Name and email stay in Cognito. */
export interface ProfileItem { department: string | null; yearOfStudy: number | null; enrollmentNo: string | null }
export type ProfilePatch = Partial<{ department: string; yearOfStudy: number; enrollmentNo: string }>;

export class ProfileStore {
  constructor(private readonly db: DynamoDBDocumentClient, private readonly table: string) {}
  async get(userId: string): Promise<ProfileItem> {
    const r = await this.db.send(new GetCommand({ TableName: this.table, Key: { PK: `USER#${userId}`, SK: 'PROFILE' }, ConsistentRead: true }));
    const i = r.Item as Partial<ProfileItem> | undefined;
    return { department: i?.department ?? null, yearOfStudy: i?.yearOfStudy ?? null, enrollmentNo: i?.enrollmentNo ?? null };
  }
  async update(userId: string, p: ProfilePatch): Promise<ProfileItem> {
    const e = Object.entries(p).filter(([, v]) => v !== undefined);
    if (!e.length) return this.get(userId);
    const r = await this.db.send(new UpdateCommand({
      TableName: this.table, Key: { PK: `USER#${userId}`, SK: 'PROFILE' }, ReturnValues: 'ALL_NEW',
      UpdateExpression: `SET ${e.map((_, i) => `#k${i} = :v${i}`).join(', ')}`,
      ExpressionAttributeNames: Object.fromEntries(e.map(([k], i) => [`#k${i}`, k])), ExpressionAttributeValues: Object.fromEntries(e.map(([, v], i) => [`:v${i}`, v])),
    }));
    const i = r.Attributes as Partial<ProfileItem>;
    return { department: i.department ?? null, yearOfStudy: i.yearOfStudy ?? null, enrollmentNo: i.enrollmentNo ?? null };
  }
}
