import { removeTestQueue, testQueueName, testRedisUrl } from "@lomi/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EXTRACT_JOB, createQueue, enqueueExtraction, type ExtractionQueue } from "./index.js";

let queue: ExtractionQueue;

beforeEach(() => {
  queue = createQueue(testRedisUrl(), testQueueName());
});

afterEach(async () => {
  await removeTestQueue(queue);
});

describe("enqueueExtraction", () => {
  it("adds one job per version, whose payload is only the version id", async () => {
    await enqueueExtraction(queue, "version-1");
    await enqueueExtraction(queue, "version-1");
    await enqueueExtraction(queue, "version-2");

    const jobs = await queue.getJobs(["waiting"]);
    expect(jobs.map((j) => j.id).sort()).toEqual(["version-1", "version-2"]);
    const job = jobs.find((j) => j.id === "version-1");
    expect(job?.name).toBe(EXTRACT_JOB);
    expect(job?.data).toEqual({ versionId: "version-1" });
    expect(job?.opts).toMatchObject({ jobId: "version-1", removeOnComplete: true, removeOnFail: true });
  });

  it("delays the job by delayMs", async () => {
    await enqueueExtraction(queue, "version-1", { delayMs: 5_000 });

    const job = await queue.getJob("version-1");
    expect(await job?.getState()).toBe("delayed");
    expect(job?.opts.delay).toBe(5_000);
  });

  it("ignores an enqueue while the version's job is delayed", async () => {
    await enqueueExtraction(queue, "version-1", { delayMs: 5_000 });
    await enqueueExtraction(queue, "version-1");

    expect(await queue.getJobCounts("waiting", "delayed")).toEqual({ waiting: 0, delayed: 1 });
  });
});
