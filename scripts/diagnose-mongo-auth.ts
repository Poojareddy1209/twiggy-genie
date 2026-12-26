import mongoose from 'mongoose';
import { env } from '../backend/src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../backend/src/db/connect.js';
import { Restaurant } from '../backend/src/models/Restaurant.js';
import { Dish } from '../backend/src/models/Dish.js';

interface ConnectionStatus {
  authInfo?: {
    authenticatedUsers?: Array<{ user: string; db: string }>;
    authenticatedUserRoles?: Array<{ role: string; db: string }>;
    authenticatedUserPrivileges?: Array<{
      resource: { db?: string; collection?: string; anyResource?: boolean };
      actions: string[];
    }>;
  };
}

try {
  await connectDatabase(env.MONGODB_URI);
  const database = mongoose.connection.db;
  if (!database) throw new Error('Mongoose connected without an active database handle');
  const status = await database.admin().command({ connectionStatus: 1, showPrivileges: true }) as ConnectionStatus;
  const users = status.authInfo?.authenticatedUsers ?? [];
  const roles = status.authInfo?.authenticatedUserRoles ?? [];
  const privileges = status.authInfo?.authenticatedUserPrivileges ?? [];
  const restaurantCollection = Restaurant.collection.name;
  const dishCollection = Dish.collection.name;
  let existingCollectionNames: string[] | null = null;
  let listCollectionsProbe: Record<string, unknown>;
  try {
    existingCollectionNames = (await database.listCollections({}, { nameOnly: true }).toArray()).map(collection => collection.name);
    listCollectionsProbe = { ok: true };
  } catch (error) {
    const candidate = error as { code?: number; codeName?: string; message?: string };
    listCollectionsProbe = {
      ok: false,
      code: candidate.code ?? null,
      codeName: candidate.codeName ?? null,
      message: String(candidate.message ?? 'listCollections probe failed').replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '[redacted MongoDB URI]')
    };
  }
  const probeRead = async (collection: string) => {
    try {
      await database.collection(collection).findOne({}, { projection: { _id: 1 } });
      return { ok: true };
    } catch (error) {
      const candidate = error as { code?: number; codeName?: string; message?: string };
      return {
        ok: false,
        code: candidate.code ?? null,
        codeName: candidate.codeName ?? null,
        message: String(candidate.message ?? 'find probe failed').replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '[redacted MongoDB URI]')
      };
    }
  };
  const readProbes = {
    restaurants: await probeRead(restaurantCollection),
    dishes: await probeRead(dishCollection)
  };
  let updateProbe: Record<string, unknown>;
  try {
    const result = await database.command({
      update: restaurantCollection,
      updates: [{ q: { id: '__twiggy_genie_readwrite_probe_no_match__' }, u: { $set: { __permissionProbe: true } }, upsert: false, multi: false }],
      ordered: true
    }) as { n?: number; nModified?: number; ok?: number };
    updateProbe = { ok: result.ok === 1, matched: result.n ?? null, modified: result.nModified ?? null, wroteData: (result.nModified ?? 0) > 0 };
  } catch (error) {
    const candidate = error as { code?: number; codeName?: string; message?: string };
    updateProbe = {
      ok: false,
      code: candidate.code ?? null,
      codeName: candidate.codeName ?? null,
      message: String(candidate.message ?? 'update probe failed').replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '[redacted MongoDB URI]')
    };
  }
  const allows = (collection: string, action: string) => privileges.some(privilege => {
    const resource = privilege.resource;
    const dbMatches = resource.anyResource === true || resource.db === mongoose.connection.name;
    const collectionMatches = !resource.collection || resource.collection === collection;
    return dbMatches && collectionMatches && (privilege.actions.includes(action) || privilege.actions.includes('anyAction'));
  });

  console.log(JSON.stringify({
    mongooseDatabase: mongoose.connection.name,
    activeDatabase: database.databaseName,
    expectedDatabase: 'twiggy_genie',
    authenticatedUsers: users,
    effectiveRoles: roles,
    privilegeCount: privileges.length,
    privilegeSummary: privileges.map(privilege => ({ resource: privilege.resource, actions: privilege.actions })),
    collections: { restaurant: restaurantCollection, dish: dishCollection },
    existingCollectionNames,
    listCollectionsProbe,
    readProbes,
    noMatchUpdateProbe: updateProbe,
    effectivePrivileges: {
      restaurantInsert: allows(restaurantCollection, 'insert'),
      restaurantUpdate: allows(restaurantCollection, 'update'),
      restaurantFind: allows(restaurantCollection, 'find'),
      dishInsert: allows(dishCollection, 'insert'),
      dishUpdate: allows(dishCollection, 'update'),
      dishFind: allows(dishCollection, 'find')
    },
    seedUsesSharedEnvironment: true
  }, null, 2));
} catch (error) {
  const value = error instanceof Error ? `${error.name}: ${error.message}` : 'Unknown diagnostic error';
  console.error(value.replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '[redacted MongoDB URI]'));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
