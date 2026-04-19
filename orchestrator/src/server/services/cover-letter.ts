import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { logger } from "@infra/logger";
import { getDataDir } from "@server/config/dataDir";
import * as jobsRepo from "@server/repositories/jobs";
import type { Job } from "@shared/types";
import { compileLatexSourceToPdf } from "./resume-renderer/latex";

const OUTPUT_DIR = join(getDataDir(), "pdfs");

function slugForFilename(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug || "company";
}

const COVER_LETTER_TEMPLATE = String.raw`\documentclass[a4paper,10pt]{letter}
\usepackage[utf8]{inputenc}
\usepackage[margin=1in]{geometry}

\begin{document}

\date{\today}

\begin{letter}{[Hiring Manager's Name] \\
    [Company Name] \\
    [Company Address] \\
    [City, State, ZIP]}

\opening{Dear Hiring Manager,}

I am excited to apply for the [Role Title] role at [Company Name], bringing expertise in both frontend and backend development. Over the past few years, I have architected scalable web applications using React, Angular, Next.js, and Node.js, while developing REST APIs and microservices. My experience with cloud deployment on AWS, Docker, and CI/CD pipelines has allowed me to optimize development workflows. I thrive on solving complex problems, integrating modern technologies, and delivering high-performing, user-centric applications efficiently across teams and regions.

At Kinaxis, I designed distributed Java backend services handling over one million transactions daily, using Kafka and Hadoop to improve throughput and fault tolerance. I created REST APIs that improved data retrieval and API performance by 42\% under peak load, while implementing asynchronous pipelines that reduced latency 30\%. Automating AWS cloud components and CI/CD pipelines sped up release cycles by 35\%, enabling deployment and integration. My hands-on experience with Docker containers ensured consistent multi-environment deployments across staging and production, driving reliability.

During my tenure at Sterling Information Technologies, I focused on frontend, building multi-page Next.js and React platforms with TypeScript and Tailwind CSS. I engineered reusable Radix UI components and utility classes, standardizing layouts across twenty pages, which reduced development time while improving maintainability. Integrating backend workflows with Stripe and Firestore improved transaction reliability by 28\%. Deploying applications on AWS EC2 with secure environment further strengthened full-stack skills, showing my ability to deliver responsive, consistent \& visually applications for end-users.

As a freelance Software Engineer, I twelve microservices using Java Spring Boot and Spring Cloud, improving system scalability and deployment speed by 40\%. I implemented Apache Kafka event streams with circuit breakers, reducing inter-service latency by 35\% while ensuring 99.9\% uptime. Developing twenty-five secure REST APIs integrated with MS SQL Server enabled complete data migration with zero downtime. Centralized logging and monitoring of cloud-hosted microservices allowed detection. These highlight my skill in backend solutions that complement frontend interfaces seamlessly.

My educational background, including a Master’s in Applied Computing from the University of Windsor \& a Bachelor’s in Computer Science from SRM University, strengthens my theoretical \& practical knowledge in modern technologies. Certified in Azure (104, 900, SC900), I possess advanced cloud skills that complement full-stack development. I am eager to contribute to [Company Name] by designing innovative web applications, optimizing backend performance \& ensuring scalable, secure, and maintainable systems. I welcome the opportunity to discuss how my expertise aligns with your technical objectives.  

\closing{Sincerely, \\
Sumanth Pabba \\
\texttt{pabbasumanth8@gmail.com} \\
+1 (437)-329-9563}

\end{letter}

\end{document}
`;

function escapeLatexText(value: string): string {
  return value
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([#$%&_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

function normalizeText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function splitLocation(value: string | null | undefined): {
  address: string;
  cityLine: string;
} {
  const normalized = normalizeText(value);
  if (!normalized) {
    return {
      address: "Address unavailable",
      cityLine: "Location unavailable",
    };
  }

  const parts = normalized
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length <= 1) {
    return {
      address: "Address unavailable",
      cityLine: normalized,
    };
  }

  return {
    address: parts[0] ?? "Address unavailable",
    cityLine: parts.slice(1).join(", ") || normalized,
  };
}

function buildCoverLetterSource(job: Job): string {
  const companyName = normalizeText(job.employer) ?? "Company";
  const roleTitle = normalizeText(job.title) ?? "Software Engineer";
  const { address, cityLine } = splitLocation(job.location);

  return COVER_LETTER_TEMPLATE
    .replaceAll("[Hiring Manager's Name]", escapeLatexText("Hiring Manager"))
    .replaceAll("[Company Name]", escapeLatexText(companyName))
    .replaceAll("[Company Address]", escapeLatexText(address))
    .replaceAll("[City, State, ZIP]", escapeLatexText(cityLine))
    .replaceAll("[Role Title]", escapeLatexText(roleTitle));
}

export async function generateCoverLetterPdf(jobId: string): Promise<{
  success: boolean;
  pdfPath?: string;
  pdfUrl?: string;
  error?: string;
}> {
  try {
    const job = await jobsRepo.getJobById(jobId);
    if (!job) {
      return { success: false, error: "Job not found" };
    }

    if (!existsSync(OUTPUT_DIR)) {
      await mkdir(OUTPUT_DIR, { recursive: true });
    }

    const companySlug = slugForFilename(job.employer || "company");
    const fileName = `${companySlug}-CoverLetter.pdf`;
    const outputPath = join(OUTPUT_DIR, fileName);
    const latexSource = buildCoverLetterSource(job);

    await compileLatexSourceToPdf({
      source: latexSource,
      outputPath,
      jobId,
    });

    logger.info("Generated cover letter PDF", {
      jobId,
      outputPath,
    });

    return {
      success: true,
      pdfPath: outputPath,
      pdfUrl: `/pdfs/${fileName}`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    logger.error("Failed to generate cover letter PDF", {
      jobId,
      error,
    });
    return { success: false, error: message };
  }
}
