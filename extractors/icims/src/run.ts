import type { CreateJobInput } from "@shared/types/jobs";

export type IcimsProgressEvent =
  | {
      type: "page_start";
      pageIndex: number;
      totalCollected: number;
      careerUrl: string;
    }
  | {
      type: "page_complete";
      pageIndex: number;
      jobsOnPage: number;
      totalCollected: number;
      careerUrl: string;
    };

export interface RunIcimsOptions {
  careerUrl: string;
  companyName: string;
  searchTerms?: string[];
  maxJobs?: number;
  onProgress?: (event: IcimsProgressEvent) => void;
  shouldCancel?: () => boolean;
  fetchImpl?: typeof fetch;
}

export interface IcimsResult {
  success: boolean;
  jobs: CreateJobInput[];
  error?: string;
}

interface IcimsJob {
  id?: number;
  title?: string;
  job_url?: string;
  posted_date?: string;
  normalized_location?: string;
  absolute_url?: string;
  additionalFields?: Record<string, string>;
}

interface IcimsSearchResponse {
  jobs?: IcimsJob[];
  total?: number;
  hasMore?: boolean;
}

function parseIcimsBaseUrl(careerUrl: string): {
  origin: string;
  portalPath: string;
  apiBase: string;
} | null {
  // Matches: https://careers-{company}.icims.com/jobs/search
  // or: https://{company}.icims.com/jobs/search
  // or: https://careers.{company}.com/jobs (iCIMS hosted)
  try {
    const url = new URL(careerUrl);
    const origin = url.origin;
    const portalPath = url.pathname.replace(/\/+$/, "");

    return {
      origin,
      portalPath,
      apiBase: `${origin}/jobs/search`,
    };
  } catch {
    return null;
  }
}

function mapIcimsJob(
  job: IcimsJob,
  origin: string,
  companyName: string,
): CreateJobInput | null {
  if (!job.title) return null;

  const jobUrl =
    job.absolute_url ||
    job.job_url ||
    (job.id ? `${origin}/jobs/${job.id}/job` : null);
  if (!jobUrl) return null;

  return {
    source: "icims",
    sourceJobId: job.id ? String(job.id) : undefined,
    title: job.title,
    employer: companyName,
    jobUrl,
    applicationLink: jobUrl,
    location: job.normalized_location || undefined,
    datePosted: job.posted_date || undefined,
    jobDescription: job.additionalFields?.description || undefined,
  };
}

export async function runIcims(options: RunIcimsOptions): Promise<IcimsResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxJobs = options.maxJobs ?? 200;

  const parsed = parseIcimsBaseUrl(options.careerUrl);
  if (!parsed) {
    return {
      success: false,
      jobs: [],
      error: `Invalid iCIMS career URL: ${options.careerUrl}`,
    };
  }

  const { origin } = parsed;
  const jobs: CreateJobInput[] = [];
  const seen = new Set<string>();

  try {
    const searchTerms =
      options.searchTerms && options.searchTerms.length > 0
        ? options.searchTerms
        : [""];

    for (const searchTerm of searchTerms) {
      if (options.shouldCancel?.()) return { success: true, jobs };

      let page = 1;
      const pageSize = 20;

      while (jobs.length < maxJobs) {
        if (options.shouldCancel?.()) return { success: true, jobs };

        options.onProgress?.({
          type: "page_start",
          pageIndex: page,
          totalCollected: jobs.length,
          careerUrl: options.careerUrl,
        });

        const searchUrl = new URL(`${origin}/jobs/search`);
        if (searchTerm) searchUrl.searchParams.set("q", searchTerm);
        searchUrl.searchParams.set("pr", String(page));
        searchUrl.searchParams.set("schemaId", "default");
        searchUrl.searchParams.set("o", String((page - 1) * pageSize));

        const response = await fetchImpl(searchUrl.toString(), {
          headers: {
            accept: "application/json",
            "content-type": "application/json",
          },
        });

        if (!response.ok) {
          // iCIMS portals may return HTML instead of JSON — try scraping HTML
          if (
            response.headers
              .get("content-type")
              ?.includes("text/html")
          ) {
            const html = await response.text();
            const htmlJobs = parseIcimsHtml(html, origin, options.companyName);

            let jobsOnPage = 0;
            for (const mapped of htmlJobs) {
              const dedupeKey = mapped.sourceJobId || mapped.jobUrl;
              if (seen.has(dedupeKey)) continue;
              seen.add(dedupeKey);
              jobs.push(mapped);
              jobsOnPage++;
              if (jobs.length >= maxJobs) break;
            }

            options.onProgress?.({
              type: "page_complete",
              pageIndex: page,
              jobsOnPage,
              totalCollected: jobs.length,
              careerUrl: options.careerUrl,
            });

            if (htmlJobs.length < pageSize) break;
            page++;
            continue;
          }

          return {
            success: false,
            jobs,
            error: `iCIMS API returned ${response.status} for ${options.careerUrl}`,
          };
        }

        const contentType = response.headers.get("content-type") || "";
        let data: IcimsSearchResponse;

        if (contentType.includes("application/json")) {
          data = (await response.json()) as IcimsSearchResponse;
        } else {
          const html = await response.text();
          const htmlJobs = parseIcimsHtml(html, origin, options.companyName);
          data = { jobs: htmlJobs as unknown as IcimsJob[], total: htmlJobs.length, hasMore: htmlJobs.length >= pageSize };
        }

        const postings = data.jobs ?? [];
        if (postings.length === 0) break;

        let jobsOnPage = 0;
        for (const posting of postings) {
          const mapped = mapIcimsJob(posting, origin, options.companyName);
          if (!mapped) continue;

          const dedupeKey = mapped.sourceJobId || mapped.jobUrl;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);

          jobs.push(mapped);
          jobsOnPage++;
          if (jobs.length >= maxJobs) break;
        }

        options.onProgress?.({
          type: "page_complete",
          pageIndex: page,
          jobsOnPage,
          totalCollected: jobs.length,
          careerUrl: options.careerUrl,
        });

        if (!data.hasMore || postings.length < pageSize) break;
        page++;
      }
    }

    return { success: true, jobs };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unexpected error while scraping iCIMS career site.";
    return { success: false, jobs, error: message };
  }
}

function parseIcimsHtml(
  html: string,
  origin: string,
  companyName: string,
): CreateJobInput[] {
  const jobs: CreateJobInput[] = [];
  // Match job links: /jobs/{id}/job or /jobs/{id}/{slug}
  const linkRegex = /href=["']([^"']*\/jobs\/(\d+)[^"']*)["'][^>]*>([^<]+)/gi;
  let match: RegExpExecArray | null;

  while ((match = linkRegex.exec(html)) !== null) {
    const [, href, id, title] = match;
    const trimmedTitle = title.trim();
    if (!trimmedTitle || /search|filter|page/i.test(trimmedTitle)) continue;

    const jobUrl = href.startsWith("http") ? href : `${origin}${href}`;

    jobs.push({
      source: "icims",
      sourceJobId: id,
      title: trimmedTitle,
      employer: companyName,
      jobUrl,
      applicationLink: jobUrl,
    });
  }

  return jobs;
}
