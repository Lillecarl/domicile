// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/private_areas.h"

#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/json/json_writer.h"
#include "base/location.h"
#include "base/memory/ref_counted.h"
#include "base/strings/strcat.h"
#include "base/task/sequenced_task_runner.h"
#include "ui/gfx/geometry/rect_conversions.h"
#include "ui/gfx/geometry/rect_f.h"

namespace domicile {

base::expected<std::vector<gfx::Rect>, std::string> MarkedPrivateAreas(
    const base::Value& said) {
  const auto unexpected = [&said]() {
    return base::unexpected(
        base::StrCat({"the shell's page did not say where it shows private "
                      "pages: it answered ",
                      base::WriteJson(said).value_or("nothing")}));
  };
  if (!said.is_list()) {
    return unexpected();
  }
  std::vector<gfx::Rect> areas;
  for (const base::Value& box : said.GetList()) {
    if (!box.is_list() || box.GetList().size() != 4) {
      return unexpected();
    }
    const base::ListValue& sides = box.GetList();
    for (const base::Value& side : sides) {
      if (!side.is_int() && !side.is_double()) {
        return unexpected();
      }
    }
    areas.push_back(gfx::ToEnclosingRect(gfx::RectF(
        sides[0].GetDouble(), sides[1].GetDouble(), sides[2].GetDouble(),
        sides[3].GetDouble())));
  }
  return areas;
}

base::OnceCallback<void(base::Value)> OrNoneAfter(
    base::TimeDelta patience,
    base::OnceCallback<void(base::Value)> said) {
  using Said = base::RefCountedData<base::OnceCallback<void(base::Value)>>;
  base::RepeatingCallback<void(base::Value)> first = base::BindRepeating(
      [](const scoped_refptr<Said>& said, base::Value value) {
        if (said->data) {
          std::move(said->data).Run(std::move(value));
        }
      },
      base::MakeRefCounted<Said>(std::move(said)));
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE, base::BindOnce(first, base::Value()), patience);
  return first;
}

}  // namespace domicile
