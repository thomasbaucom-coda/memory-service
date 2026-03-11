import { Queue } from "bullmq";

const redisOpts = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6380"),
  maxRetriesPerRequest: null,
};

export { redisOpts as redisConnection };

export const ingestQueue = new Queue("ingest", {
  connection: redisOpts,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: { count: 1000 },
    removeOnFail: { count: 5000 },
  },
});

export const classifyQueue = new Queue("classify", {
  connection: redisOpts,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: { count: 1000 },
    removeOnFail: { count: 5000 },
  },
});

export const extractQueue = new Queue("extract", {
  connection: redisOpts,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: { count: 1000 },
    removeOnFail: { count: 5000 },
  },
});

export const embedQueue = new Queue("embed", {
  connection: redisOpts,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: { count: 1000 },
    removeOnFail: { count: 5000 },
  },
});

export const resolveQueue = new Queue("resolve", {
  connection: redisOpts,
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: { count: 1000 },
    removeOnFail: { count: 5000 },
  },
});

export const consolidateQueue = new Queue("consolidate", {
  connection: redisOpts,
  defaultJobOptions: {
    attempts: 1,
    removeOnComplete: { count: 100 },
    removeOnFail: { count: 100 },
  },
});

export const allQueues = {
  ingest: ingestQueue,
  classify: classifyQueue,
  extract: extractQueue,
  embed: embedQueue,
  resolve: resolveQueue,
  consolidate: consolidateQueue,
};
