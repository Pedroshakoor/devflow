import type { WorkflowStep } from "../workflows/orchestrator.js";

export type StackTemplate = {
  id: string;
  name: string;
  description: string;
  stack: string;
  features: string[];
  steps: (feature: string) => Omit<WorkflowStep, "id" | "status">[];
};

// ─── Next.js TypeScript Template ─────────────────────────────────────────────

const nextjsTemplate: StackTemplate = {
  id: "nextjs-ts",
  name: "Next.js TypeScript + Tailwind + shadcn/ui",
  description: "Production-ready Next.js 14 with App Router, TypeScript, Tailwind CSS, and shadcn/ui components",
  stack: "nextjs-ts",
  features: ["auth", "api-routes", "database", "ui-component", "page", "middleware"],
  steps: (feature: string) => {
    const featureMap: Record<string, Omit<WorkflowStep, "id" | "status">[]> = {
      auth: [
        {
          name: "📋 Plan Auth Implementation",
          description: "NextAuth.js with JWT sessions, protecting routes with middleware",
          type: "info",
          requiresApproval: false,
        },
        {
          name: "📦 Install Auth Dependencies",
          description: "Install next-auth and required adapters",
          type: "command",
          command: "npm",
          args: ["install", "next-auth", "@auth/prisma-adapter", "bcryptjs", "@types/bcryptjs"],
          requiresApproval: true,
        },
        {
          name: "⚙️ Create Auth Configuration",
          description: "Write auth.ts with providers and session config",
          type: "file_write",
          filePath: "src/lib/auth.ts",
          fileContent: `import NextAuth from "next-auth";
import { PrismaAdapter } from "@auth/prisma-adapter";
import GithubProvider from "next-auth/providers/github";
import CredentialsProvider from "next-auth/providers/credentials";
import { db } from "./db";
import bcrypt from "bcryptjs";

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(db),
  providers: [
    GithubProvider({
      clientId: process.env.GITHUB_CLIENT_ID!,
      clientSecret: process.env.GITHUB_CLIENT_SECRET!,
    }),
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;
        const user = await db.user.findUnique({ where: { email: credentials.email as string } });
        if (!user || !user.password) return null;
        const valid = await bcrypt.compare(credentials.password as string, user.password);
        return valid ? user : null;
      },
    }),
  ],
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
});
`,
          requiresApproval: true,
        },
        {
          name: "🛡️ Create Auth Middleware",
          description: "Protect routes with Next.js middleware",
          type: "file_write",
          filePath: "middleware.ts",
          fileContent: `import { auth } from "@/lib/auth";
import { NextResponse } from "next/server";

export default auth((req) => {
  const isLoggedIn = !!req.auth;
  const isAuthPage = req.nextUrl.pathname.startsWith("/login") || 
                     req.nextUrl.pathname.startsWith("/register");

  if (isAuthPage && isLoggedIn) {
    return NextResponse.redirect(new URL("/dashboard", req.url));
  }

  if (!isLoggedIn && !isAuthPage && req.nextUrl.pathname.startsWith("/dashboard")) {
    return NextResponse.redirect(new URL("/login", req.url));
  }
});

export const config = {
  matcher: ["/dashboard/:path*", "/login", "/register"],
};
`,
          requiresApproval: true,
        },
        {
          name: "🧪 Run Type Check",
          description: "Verify no TypeScript errors introduced",
          type: "command",
          command: "npx",
          args: ["tsc", "--noEmit"],
          requiresApproval: false,
        },
      ],

      "api-routes": [
        {
          name: "📋 Plan API Route",
          description: "Create a RESTful API route with proper error handling and Zod validation",
          type: "info",
          requiresApproval: false,
        },
        {
          name: "📦 Install Zod",
          description: "Add Zod for request validation",
          type: "command",
          command: "npm",
          args: ["install", "zod"],
          requiresApproval: true,
        },
        {
          name: "✍️ Write API Route",
          description: "Create route handler with validation and error handling",
          type: "file_write",
          filePath: "src/app/api/example/route.ts",
          fileContent: `import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

const CreateSchema = z.object({
  name: z.string().min(1).max(255),
  email: z.string().email(),
});

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const page = parseInt(searchParams.get("page") ?? "1");
    // TODO: Implement actual data fetching
    return NextResponse.json({ data: [], page, total: 0 });
  } catch (error) {
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const data = CreateSchema.parse(body);
    // TODO: Save to database
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Validation failed", details: error.flatten() }, { status: 400 });
    }
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
`,
          requiresApproval: true,
        },
      ],

      "ui-component": [
        {
          name: "📋 Plan Component",
          description: "Create a reusable shadcn/ui-compatible React component with proper TypeScript types",
          type: "info",
          requiresApproval: false,
        },
        {
          name: "✍️ Write Component",
          description: "Create typed React component",
          type: "file_write",
          filePath: "src/components/ui/data-card.tsx",
          fileContent: `import { cn } from "@/lib/utils";

interface DataCardProps {
  title: string;
  value: string | number;
  description?: string;
  className?: string;
  trend?: "up" | "down" | "neutral";
}

export function DataCard({ title, value, description, className, trend }: DataCardProps) {
  return (
    <div className={cn(
      "rounded-lg border bg-card p-6 shadow-sm transition-shadow hover:shadow-md",
      className
    )}>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
        {trend && (
          <span className={cn(
            "text-xs font-medium",
            trend === "up" && "text-green-600",
            trend === "down" && "text-red-600",
            trend === "neutral" && "text-gray-500"
          )}>
            {trend === "up" ? "↑" : trend === "down" ? "↓" : "→"}
          </span>
        )}
      </div>
      <p className="mt-2 text-3xl font-bold tracking-tight">{value}</p>
      {description && (
        <p className="mt-1 text-xs text-muted-foreground">{description}</p>
      )}
    </div>
  );
}
`,
          requiresApproval: true,
        },
      ],
    };

    return featureMap[feature] ?? featureMap["api-routes"]!;
  },
};

// ─── FastAPI Python Template ──────────────────────────────────────────────────

const fastapiTemplate: StackTemplate = {
  id: "fastapi-python",
  name: "FastAPI + Python + SQLAlchemy",
  description: "Production FastAPI app with Pydantic v2, SQLAlchemy 2.0, Alembic migrations, and pytest",
  stack: "fastapi-python",
  features: ["auth", "endpoint", "model", "migration", "test"],
  steps: (feature: string) => {
    const featureMap: Record<string, Omit<WorkflowStep, "id" | "status">[]> = {
      endpoint: [
        {
          name: "📋 Plan Endpoint",
          description: "Create a FastAPI router with Pydantic validation and SQLAlchemy",
          type: "info",
          requiresApproval: false,
        },
        {
          name: "✍️ Write Router",
          description: "Create FastAPI endpoint with full CRUD",
          type: "file_write",
          filePath: "app/routers/items.py",
          fileContent: `from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from typing import List
from ..database import get_db
from ..models import Item
from ..schemas import ItemCreate, ItemUpdate, ItemResponse

router = APIRouter(prefix="/items", tags=["items"])


@router.get("/", response_model=List[ItemResponse])
async def list_items(
    skip: int = 0,
    limit: int = 100,
    db: Session = Depends(get_db)
):
    return db.query(Item).offset(skip).limit(limit).all()


@router.post("/", response_model=ItemResponse, status_code=status.HTTP_201_CREATED)
async def create_item(item: ItemCreate, db: Session = Depends(get_db)):
    db_item = Item(**item.model_dump())
    db.add(db_item)
    db.commit()
    db.refresh(db_item)
    return db_item


@router.get("/{item_id}", response_model=ItemResponse)
async def get_item(item_id: int, db: Session = Depends(get_db)):
    item = db.query(Item).filter(Item.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    return item


@router.put("/{item_id}", response_model=ItemResponse)
async def update_item(item_id: int, item: ItemUpdate, db: Session = Depends(get_db)):
    db_item = db.query(Item).filter(Item.id == item_id).first()
    if not db_item:
        raise HTTPException(status_code=404, detail="Item not found")
    for key, value in item.model_dump(exclude_unset=True).items():
        setattr(db_item, key, value)
    db.commit()
    db.refresh(db_item)
    return db_item


@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_item(item_id: int, db: Session = Depends(get_db)):
    item = db.query(Item).filter(Item.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    db.delete(item)
    db.commit()
`,
          requiresApproval: true,
        },
        {
          name: "✍️ Write Pydantic Schemas",
          description: "Create Pydantic v2 request/response models",
          type: "file_write",
          filePath: "app/schemas.py",
          fileContent: `from pydantic import BaseModel, ConfigDict
from datetime import datetime
from typing import Optional


class ItemBase(BaseModel):
    name: str
    description: Optional[str] = None
    price: float
    is_active: bool = True


class ItemCreate(ItemBase):
    pass


class ItemUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    price: Optional[float] = None
    is_active: Optional[bool] = None


class ItemResponse(ItemBase):
    model_config = ConfigDict(from_attributes=True)
    
    id: int
    created_at: datetime
    updated_at: datetime
`,
          requiresApproval: true,
        },
        {
          name: "🧪 Run Tests",
          description: "Execute pytest",
          type: "command",
          command: "python",
          args: ["-m", "pytest", "-v", "--tb=short"],
          requiresApproval: false,
        },
      ],

      model: [
        {
          name: "✍️ Write SQLAlchemy Model",
          description: "Create SQLAlchemy 2.0 model with timestamps",
          type: "file_write",
          filePath: "app/models.py",
          fileContent: `from sqlalchemy import Column, Integer, String, Float, Boolean, DateTime, func
from .database import Base


class Item(Base):
    __tablename__ = "items"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(255), nullable=False, index=True)
    description = Column(String(1000), nullable=True)
    price = Column(Float, nullable=False)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, server_default=func.now(), nullable=False)
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now(), nullable=False)

    def __repr__(self) -> str:
        return f"<Item id={self.id} name={self.name!r}>"
`,
          requiresApproval: true,
        },
        {
          name: "🔄 Generate Migration",
          description: "Auto-generate Alembic migration",
          type: "command",
          command: "python",
          args: ["-m", "alembic", "revision", "--autogenerate", "-m", "add items table"],
          requiresApproval: true,
        },
        {
          name: "⬆️ Run Migration",
          description: "Apply migration to database",
          type: "command",
          command: "python",
          args: ["-m", "alembic", "upgrade", "head"],
          requiresApproval: true,
        },
      ],
    };

    return featureMap[feature] ?? featureMap["endpoint"]!;
  },
};

// ─── Express TypeScript Template ──────────────────────────────────────────────

const expressTemplate: StackTemplate = {
  id: "express-ts",
  name: "Express.js TypeScript + Prisma",
  description: "Type-safe Express API with Prisma ORM, Zod validation, and Jest testing",
  stack: "express-ts",
  features: ["route", "middleware", "model"],
  steps: (feature: string) => [
    {
      name: `📋 Plan ${feature} Implementation`,
      description: `Create Express ${feature} with TypeScript and Zod validation`,
      type: "info",
      requiresApproval: false,
    },
    {
      name: `✍️ Scaffold ${feature}`,
      description: `Generate boilerplate for ${feature}`,
      type: "file_write",
      filePath: `src/routes/${feature}.ts`,
      fileContent: `import { Router, Request, Response } from "express";
import { z } from "zod";

const router = Router();

const Schema = z.object({
  // TODO: Define your schema
});

router.get("/", async (req: Request, res: Response) => {
  try {
    // TODO: Implement
    res.json({ data: [] });
  } catch (error) {
    res.status(500).json({ error: "Internal Server Error" });
  }
});

export default router;
`,
      requiresApproval: true,
    },
  ],
};

// ─── Registry ─────────────────────────────────────────────────────────────────

export const TEMPLATES: Record<string, StackTemplate> = {
  "nextjs-ts": nextjsTemplate,
  "fastapi-python": fastapiTemplate,
  "express-ts": expressTemplate,
};

export function getTemplate(stack: string): StackTemplate | null {
  return TEMPLATES[stack] ?? null;
}

export function listTemplates(): StackTemplate[] {
  return Object.values(TEMPLATES);
}
